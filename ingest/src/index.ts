import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { COLLECTORS, upsertCompanies } from "./collectors";
import { enrichCompany } from "./enrich";

export interface Env {
  DB: D1Database;
  ENRICH_QUEUE: Queue<EnrichMessage>;
  INGEST_WORKFLOW: Workflow;
  STALE_AFTER_DAYS: string;
  MAX_COMPANIES_PER_RUN: string;
  USER_AGENT: string;
}

export interface EnrichMessage {
  companyId: number;
  runId: number;
}

interface IngestParams {
  trigger: string;
}

/**
 * Ingestion pipeline. Each step is retried on failure and its result is saved,
 * so a crash halfway resumes from the last finished step.
 *
 *   start run → collect sources → find stale companies → enqueue enrichment → finish run
 *
 * Enrichment itself happens in the queue consumer below, one company per message.
 */
export class IngestWorkflow extends WorkflowEntrypoint<Env, IngestParams> {
  async run(event: WorkflowEvent<IngestParams>, step: WorkflowStep) {
    const runId = await step.do("start run", async () => {
      const row = await this.env.DB.prepare(
        "INSERT INTO job_runs (workflow_id, started_at, status) VALUES (?, datetime('now'), 'running') RETURNING id",
      )
        .bind(event.instanceId ?? null)
        .first<{ id: number }>();
      return row!.id;
    });

    const collected = await step.do(
      "collect sources",
      { retries: { limit: 3, delay: "30 seconds", backoff: "exponential" }, timeout: "15 minutes" },
      async () => {
        const perSource: Record<string, number> = {};
        for (const collector of COLLECTORS) {
          const rows = await collector.collect(this.env);
          perSource[collector.name] = await upsertCompanies(this.env.DB, rows);
        }
        return perSource;
      },
    );

    const staleIds = await step.do("find stale companies", async () => {
      const days = Number(this.env.STALE_AFTER_DAYS) || 30;
      const limit = Number(this.env.MAX_COMPANIES_PER_RUN) || 500;
      const { results } = await this.env.DB.prepare(
        `SELECT id FROM companies
         WHERE last_refreshed_at IS NULL OR last_refreshed_at < datetime('now', ?)
         ORDER BY last_refreshed_at IS NOT NULL, last_refreshed_at
         LIMIT ?`,
      )
        .bind(`-${days} days`, limit)
        .all<{ id: number }>();
      return results.map((r) => r.id);
    });

    await step.do("enqueue enrichment", async () => {
      // sendBatch accepts at most 100 messages per call
      for (let i = 0; i < staleIds.length; i += 100) {
        const chunk = staleIds.slice(i, i + 100);
        await this.env.ENRICH_QUEUE.sendBatch(chunk.map((companyId) => ({ body: { companyId, runId } })));
      }
      return staleIds.length;
    });

    await step.do("finish run", async () => {
      const stats = { trigger: event.payload.trigger, collected, enqueued: staleIds.length };
      await this.env.DB.prepare(
        "UPDATE job_runs SET finished_at = datetime('now'), status = 'completed', stats = ? WHERE id = ?",
      )
        .bind(JSON.stringify(stats), runId)
        .run();
      return stats;
    });
  }
}

export default {
  // Cron trigger → start one Workflow instance
  async scheduled(controller, env) {
    const instance = await env.INGEST_WORKFLOW.create({ params: { trigger: `cron ${controller.cron}` } });
    console.log(`Started ingestion workflow ${instance.id}`);
  },

  // Queue consumer → enrich one company per message
  async queue(batch, env) {
    for (const msg of batch.messages) {
      try {
        await enrichCompany(env, msg.body.companyId);
        msg.ack();
      } catch (err) {
        console.error(`Enrichment failed for company ${msg.body.companyId}`, err);
        msg.retry({ delaySeconds: 120 });
      }
    }
  },

  // No public HTTP surface: start a run manually with `npx wrangler workflows trigger partner-finder-ingest`
  async fetch() {
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env, EnrichMessage>;
