-- Inspect completed Acme Demo activity after running either seed-auth-users wrapper.
-- To post activity with already provisioned demo accounts, pass --activity-only to the wrapper.
-- The application posts inventory, receiving and sales together with their audit and costing records.
-- This query is read-only and covers only the fixed Acme Demo workspace.

SELECT
    kind,
    COUNT(*) AS completed_operations
FROM public.operation_results
WHERE ecosystem_id = '33333333-3333-4333-8333-333333333301'
  AND response_json IS NOT NULL
GROUP BY kind
ORDER BY kind;
