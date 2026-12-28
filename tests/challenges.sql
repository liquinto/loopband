-- Checks the challenges and recovery codes. Every line must say t.
\set ON_ERROR_STOP 1
\pset tuples_only on
begin;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test', '{"name":"Anna"}'), ('00000000-0000-0000-0000-00000000000b', 'b@test', '{"name":"Bram"}'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test', '{"name":"Cas"}');
create function pg_temp.fails(q text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return true; end $$;
create function pg_temp.as_user(who text) returns void language sql as $$ select set_config('request.jwt.claims', format('{"sub":"00000000-0000-0000-0000-00000000000%s"}', who), true) $$;
create function pg_temp.walk(at timestamptz, km float) returns void language plpgsql as $$
declare r public.routes; begin
  select * into r from public.routes where user_id = auth.uid() and deleted_at is null limit 1;
  perform public.save_walk(r.id, jsonb_build_object('client_id', gen_random_uuid(), 'at', to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
    'source', 'typed', 'belt_km', km, 'minutes', 20, 'from_km', r.at_km, 'to_km', r.at_km + km, 'trace', '[[0,0],[1200,1]]'::jsonb));
end $$;
grant execute on all functions in schema pg_temp to public;
select code as home from homes h join profiles p on p.home_id = h.id where p.name = 'Anna' \gset
set local role authenticated;
select pg_temp.as_user('a');
select pg_temp.fails('select start_race(5)');  -- alone
insert into routes (start_name, end_name, points, total_km, party) values ('A', 'B', '[[1,1,0],[2,2,100]]', 100, '00000000-0000-0000-0000-0000000000ff');
select pg_temp.as_user('b');
select join_home(:'home');
select join_party('00000000-0000-0000-0000-0000000000ff');
reset role;
update profiles set home_since = '2026-12-01' where name in ('Anna', 'Bram');
set local role authenticated;
select pg_temp.as_user('a'); select pg_temp.walk('2026-12-15 12:00Z', 5);
select pg_temp.as_user('b'); select pg_temp.walk('2026-12-16 12:00Z', 8); select pg_temp.walk('2026-12-22 12:00Z', 1);
-- Bram won both finished weeks; the week of 28 December isn't over.
select jsonb_array_length(challenges('2026-12-28') -> 'weeks') = 2;
select challenges('2026-12-28') #>> '{weeks,1,name}' = 'Bram' and (challenges('2026-12-28') #>> '{weeks,1,km}')::float = 8;
select jsonb_array_length(challenges('2026-12-22') -> 'weeks') = 1;
-- A race over 3 km counts only walks from now on.
select start_race(3);
select (challenges('2026-12-28') #>> '{races,0,people,0,km}')::float = 0;
select pg_temp.as_user('a'); select pg_temp.walk(now() + interval '1 hour', 2);
select challenges('2026-12-28') #>> '{races,0,people,0,name}' = 'Anna' and challenges('2026-12-28') #>> '{races,0,people,0,finished_at}' is null;
select pg_temp.walk(now() + interval '2 hours', 2);
select pg_temp.as_user('b'); select pg_temp.walk(now() + interval '3 hours', 4);
select challenges('2026-12-28') #>> '{races,0,people,0,name}' = 'Anna' and (challenges('2026-12-28') #>> '{races,0,people,0,me}') = 'false'
  and challenges('2026-12-28') #>> '{races,0,people,1,finished_at}' is not null;
select pg_temp.fails(format('select cancel_race(%s)', challenges('2026-12-28') #>> '{races,0,id}'));  -- already won
-- A race to a place on the shared route. Anna is at 9 km, Bram at 13 km.
select id as route from routes where user_id = auth.uid() \gset
select pg_temp.fails(format('select start_place_race(%s, ''Town'', 12)', :route));
select start_place_race(:route, 'Town', 15);
select challenges('2026-12-28') #>> '{races,0,place}' = 'Town' and (challenges('2026-12-28') #>> '{races,0,people,0,km}')::float = 13;
select pg_temp.walk(now() + interval '4 hours', 3);
select challenges('2026-12-28') #>> '{races,0,people,0,name}' = 'Bram' and challenges('2026-12-28') #>> '{races,0,people,0,finished_at}' is not null;
select start_race(50);
select (challenges('2026-12-28') #>> '{races,0,id}')::bigint as open \gset
-- Someone from another home sees and changes nothing.
select pg_temp.as_user('c');
select challenges('2026-12-28') = '{"weeks": [], "races": []}';
select cancel_race(:open);
select pg_temp.fails('select * from races');
select pg_temp.fails(format('select * from race_state(%s)', :open));
select pg_temp.fails('update profiles set home_since = ''2020-01-01''');
select pg_temp.fails('select pg_temp.walk(now(), 1) from (select 1) x where 1/0 = 1');
select pg_temp.as_user('a');
select jsonb_array_length(challenges('2026-12-28') -> 'races') = 3;
select cancel_race(:open);
select jsonb_array_length(challenges('2026-12-28') -> 'races') = 2;
select pg_temp.fails('insert into walks (route_id, client_id, at, source, belt_km, from_km, to_km) select id, ''x'', ''2026-99-99T00:00:00+00:00'', ''typed'', 1, 0, 1 from routes');
select jsonb_array_length(trace) = 2 from walks limit 1;
-- Recovery codes.
select not has_recovery_code();
select new_recovery_code() as old \gset
select new_recovery_code() as code \gset
select has_recovery_code() and length(:'code') = 16;
select pg_temp.fails('select * from recovery');
select pg_temp.fails(format('select recovery_owner(''a@test'', %L)', :'code'));
select pg_temp.fails('select finish_recovery(''00000000-0000-0000-0000-00000000000a'')');
reset role;
insert into auth.sessions (user_id) values ('00000000-0000-0000-0000-00000000000a');
set local role service_role;
select recovery_owner('a@test', :'old') is null and recovery_owner('b@test', :'code') is null;
select recovery_owner(' A@Test ', lower(regexp_replace(:'code', '(....)', '\1-', 'g'))) = '00000000-0000-0000-0000-00000000000a';
select finish_recovery('00000000-0000-0000-0000-00000000000a');
select recovery_owner('a@test', :'code') is null;
reset role;
select count(*) = 0 from auth.sessions;
rollback;
