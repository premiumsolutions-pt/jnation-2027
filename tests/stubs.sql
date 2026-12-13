-- Minimal stand-ins for the Supabase platform objects the schema relies on (local test only)
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create schema auth; create schema extensions; create schema net;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.jwt() to anon, authenticated;
create table net.calls (id bigserial primary key, at timestamptz default now(), url text, body jsonb);
create or replace function net.http_post(url text, body jsonb, headers jsonb) returns bigint language plpgsql security definer as $$
declare i bigint; begin insert into net.calls(url, body) values (url, body) returning id into i; return i; end $$;
grant usage on schema net to public;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id bigserial primary key, bucket_id text, name text);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
