-- Checks who sees what on the social page. Every line must say t.
\set ON_ERROR_STOP 1
\pset tuples_only on
begin;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test', '{"name":"Anna"}'), ('00000000-0000-0000-0000-00000000000b', 'b@test', '{"name":"Bram"}'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test', '{"name":"Cas"}');
create function pg_temp.fails(q text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return true; end $$;
create function pg_temp.as_user(who text) returns void language sql as $$ select set_config('request.jwt.claims', format('{"sub":"00000000-0000-0000-0000-00000000000%s"}', who), true) $$;
grant execute on all functions in schema pg_temp to public;
set local role authenticated;
select pg_temp.as_user('a');
insert into routes (start_name, end_name, points, total_km) values ('A', 'B', '[[1,1,0],[2,2,100]]', 100) returning id as route \gset
select save_walk(:route, '{"client_id":"x","at":"2026-12-28T12:00:00+01:00","source":"typed","belt_km":5,"minutes":60,"from_km":0,"to_km":4}');
select id as walk from walks \gset
select share_walk(:walk, 0, 4, ' Nice! ', '[[1,1],[1.1,1.1]]', '[{"article":"Tower","name":"T","link":"javascript:x"},{"name":"no article"}]') as post \gset
select share_walk(:walk, 1, 2, '', '[[1,1],[1.1,1.1]]', '[]') as part \gset
select feed() #>> '{1,note}' = 'Nice!' and (feed() #>> '{1,belt_km}')::float = 5 and feed() #> '{1,cards}' = '[{"article":"Tower","name":"T"}]';
select (feed() #>> '{0,belt_km}')::float = 1.25 and feed() #>> '{0,minutes}' is null and feed() #>> '{0,note}' is null and not (feed() #>> '{0,whole}')::boolean;
select pg_temp.fails(format('select share_walk(%s, 1, 5, null, ''[[1,1],[2,2]]'', ''[]'')', :walk));
select pg_temp.fails(format('select share_walk(%s, 1, 2, null, ''[[1,"x"],[2,2]]'', ''[]'')', :walk));
select pg_temp.fails(format('select share_walk(%s, 1, 2, null, ''[[1,2,3],[2,2]]'', ''[]'')', :walk));
select friend_code as code from profiles \gset
select pg_temp.fails(format('select add_friend(%L)', :'code'));
select pg_temp.fails('update profiles set friend_code = ''A''');
-- Strangers see nothing and can't react.
select pg_temp.as_user('b');
select feed() = '[]' and social_news() = 0;
select pg_temp.fails(format('select cheer(%s, true)', :post)) and pg_temp.fails(format('select add_comment(%s, ''hi'')', :post));
select pg_temp.fails(format('select share_walk(%s, 0, 4, null, ''[[1,1],[2,2]]'', ''[]'')', :walk));
select pg_temp.fails('select * from posts') and pg_temp.fails('select * from friends') and pg_temp.fails('select * from comments') and pg_temp.fails('select * from circle()');
select pg_temp.fails('select add_friend(''nope'')');
select delete_post(:post);
-- Friends see each other, both ways.
select add_friend(lower(:'code')) = 'Anna';
select social_news() = 0 and jsonb_array_length(feed()) = 2;
select cheer(:post, true), cheer(:post, true), add_comment(:post, ' Well done ');
select pg_temp.fails(format('select add_comment(%s, ''  '')', :post));
select (feed() #>> '{1,cheered}')::boolean and feed() #>> '{1,comments,0,words}' = 'Well done' and (feed() #>> '{1,comments,0,removable}')::boolean;
select pg_temp.as_user('a');
reset role;
update profiles set social_seen = now() - interval '1 minute';
set local role authenticated;
select social_news() = 2;
select feed() #>> '{1,cheers,0}' = 'Bram' and my_friends() #>> '{friends,0,name}' = 'Bram';
-- A friend of a friend sees nothing.
select pg_temp.as_user('c');
select friend_code as ccode from profiles \gset
select pg_temp.as_user('b');
select add_friend(:'ccode') = 'Cas';
select pg_temp.as_user('c');
select feed() = '[]';
select feed() = '[]' and pg_temp.fails(format('select cheer(%s, true)', :post));
select delete_comment((select min(id) from generate_series(1, 1000) id));
-- The owner may remove a comment; after unfriending nothing is left to see.
select pg_temp.as_user('a');
select (feed() #>> '{1,comments,0,id}')::bigint as comment \gset
select delete_comment(:comment);
select jsonb_array_length(feed() #> '{1,comments}') = 0;
-- Outfits: a friend sees yours, and only the parts that are an outfit.
insert into lookups (key, value) values ('look', '{"body":"woman","hat":"beret","secret":"x"}');
select feed() #> '{0,look}' = '{"body":"woman","hat":"beret"}';
select look is not null from home_people('2026-12-28');
select pg_temp.fails('select look_of(''00000000-0000-0000-0000-00000000000b'')');
select pg_temp.as_user('b');
select my_friends() #> '{friends,0,look}' = '{"body":"woman","hat":"beret"}' and feed() #> '{0,look}' = '{"body":"woman","hat":"beret"}';
select count(*) = 0 from lookups;
select pg_temp.as_user('a');
select remove_friend('00000000-0000-0000-0000-00000000000b');
select new_friend_code();
select friend_code <> :'code' from profiles;
select pg_temp.as_user('b');
select feed() = '[]' and pg_temp.fails(format('select add_friend(%L)', :'code'));
select pg_temp.as_user('a');
select delete_post(:post);
select jsonb_array_length(feed()) = 1 and jsonb_array_length(feed(:part)) = 0;
rollback;
