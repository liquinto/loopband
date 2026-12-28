-- Checks that people can't reach each other's data. Every line must say t.
\set ON_ERROR_STOP 1
\pset tuples_only on
begin;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test', '{"name":"Anna"}'), ('00000000-0000-0000-0000-00000000000b', 'b@test', '{"name":"Bram"}');
create function pg_temp.fails(q text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return true; end $$;
create function pg_temp.touches(q text) returns bigint language plpgsql as $$ declare n bigint; begin execute q; get diagnostics n = row_count; return n; end $$;
grant execute on all functions in schema pg_temp to public;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a"}';
insert into routes (start_name, end_name, points, total_km, party) values ('A', 'B', '[[1,1,0],[2,2,10]]', 10, '00000000-0000-0000-0000-0000000000ff');
select (save_walk((select id from routes), '{"client_id":"w1","at":"2026-12-28T12:00:00+01:00","source":"typed","belt_km":2,"minutes":20,"from_km":0,"to_km":2}') ? 'walk');
select (save_walk((select id from routes), '{"client_id":"w1","at":"2026-12-28T12:00:00+01:00","source":"typed","belt_km":2,"minutes":20,"from_km":0,"to_km":2}') ? 'again');
select (save_walk((select id from routes), '{"client_id":"w2","at":"2026-12-28T12:00:00+01:00","source":"typed","belt_km":2,"minutes":20,"from_km":0,"to_km":2}') ? 'moved');
select id as route from routes \gset
select id as walk from walks \gset
select my_home() ->> 'code' as code \gset
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b"}';
select count(*) = 0 from routes;
select count(*) = 0 from walks;
select count(*) = 1 from profiles;
select pg_temp.touches(format('update routes set at_km = 9 where id = %s', :route)) = 0;
select pg_temp.touches(format('delete from walks where id = %s', :walk)) = 0;
select pg_temp.fails('select * from homes');
select pg_temp.fails('update profiles set home_id = gen_random_uuid()');
select pg_temp.fails(format('select save_walk(%s, ''{"client_id":"x","at":"2026-12-28T12:00:00+01:00","source":"typed","belt_km":2,"from_km":2,"to_km":3}'')', :route));
select pg_temp.fails(format('select undo_walk(%s, %s)', :route, :walk));
select pg_temp.fails(format('insert into walks (route_id, client_id, at, source, belt_km, from_km, to_km) values (%s, ''x'', ''2026-12-28T12:00:00+01:00'', ''typed'', 1, 0, 1)', :route));
select pg_temp.fails('insert into routes (user_id, start_name, end_name, points, total_km) values (''00000000-0000-0000-0000-00000000000a'', ''A'', ''B'', ''[[1,1,0],[2,2,10]]'', 10)');
select count(*) = 0 from joinable();
select pg_temp.fails('select join_party(''00000000-0000-0000-0000-0000000000ff'')');
-- Knowing someone's group is not enough to see them.
insert into routes (start_name, end_name, points, total_km, party) values ('A', 'B', '[[1,1,0],[2,2,10]]', 10, '00000000-0000-0000-0000-0000000000ff') returning id as mine \gset
select count(*) = 0 from companions(:mine);
select count(*) = 1 from home_people('2026-12-28');
select pg_temp.fails('select join_home(''WRONG'')');
delete from walks; update routes set party = null, deleted_at = now();
-- With the home code they do see each other.
select join_home(:'code');
select count(*) = 2 from home_people('2026-12-28');
select sum(week_km) = 2 from home_people('2026-12-28');
select join_party('00000000-0000-0000-0000-0000000000ff') as joined \gset
select count(*) = 1 from companions(:joined);
select count(*) = 0 from walks;
select leave_home();
select count(*) = 0 from companions(:joined);
reset role;
set local role anon;
set local request.jwt.claims = '';
select pg_temp.fails('select * from routes');
select pg_temp.fails('select my_home()');
select pg_temp.fails('select join_home(''x'')');
rollback;
