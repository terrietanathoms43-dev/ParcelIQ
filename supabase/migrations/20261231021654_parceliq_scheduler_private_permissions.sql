begin;
-- pg_net's request queue contains the authorization header; only trusted database roles may inspect it.
revoke all on schema net from public,anon,authenticated;
revoke all on all tables in schema net from public,anon,authenticated;
revoke all on all sequences in schema net from public,anon,authenticated;
revoke all on all functions in schema net from public,anon,authenticated;
revoke all on schema cron from public,anon,authenticated;
revoke all on all tables in schema cron from public,anon,authenticated;
revoke all on all sequences in schema cron from public,anon,authenticated;
revoke all on all functions in schema cron from public,anon,authenticated;
commit;
