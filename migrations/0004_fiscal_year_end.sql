-- Month the company's fiscal year ends (1 = January ... 12 = December). NULL = unknown.
-- Source: period end date of the annual report / ESEF filing, or the business registry.
ALTER TABLE companies ADD COLUMN fiscal_year_end_month INTEGER CHECK (fiscal_year_end_month BETWEEN 1 AND 12);
