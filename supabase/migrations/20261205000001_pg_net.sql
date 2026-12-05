-- The pg_cron jobs from 20261202000007_ops.sql call edge functions through
-- pg_net (public.call_edge_job → net.http_post). The local stack ships pg_net
-- enabled, a fresh hosted project does not — without it every edge job fails
-- at runtime. Same schema as the local stack, so this is a no-op there.
create extension if not exists pg_net with schema extensions;
