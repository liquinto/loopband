-- LoopBand: everyone has an account and belongs to one home. People in the same
-- home see each other's name, distances and shared routes. Nobody else does.

create table public.homes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  street_key text check (length(street_key) <= 300)
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  goal_km double precision check (goal_km between 1 and 500),
  home_id uuid not null references public.homes (id)
);
create index profiles_by_home on public.profiles (home_id);

create table public.routes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  start_name text not null check (length(start_name) <= 100),
  end_name text not null check (length(end_name) <= 100),
  title text check (length(title) <= 60),
  emoji text check (length(emoji) <= 16),
  ready_key text check (length(ready_key) <= 40),
  points jsonb not null check (jsonb_typeof(points) = 'array' and jsonb_array_length(points) between 2 and 60000),
  stops jsonb check (jsonb_typeof(stops) = 'array'),
  total_km double precision not null check (total_km > 0 and total_km < 50000),
  at_km double precision not null default 0 check (at_km >= 0 and at_km <= total_km),
  near text check (length(near) <= 200),
  use_weather boolean not null default true,
  party uuid,
  live_at_km double precision,   -- where someone who walks together is right now
  live_seen timestamptz,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  deleted_at timestamptz
);
create index routes_by_user on public.routes (user_id);
create index routes_by_party on public.routes (party) where party is not null;

create table public.walks (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  route_id bigint not null references public.routes (id) on delete cascade,
  client_id text not null check (length(client_id) between 1 and 64),
  -- The walker's own clock with its offset, because "before 7:00" is about local time.
  at text not null check (at ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$'),
  source text not null check (source in ('typed', 'live', 'treadmill')),
  belt_km double precision not null check (belt_km > 0 and belt_km <= 100),
  minutes double precision check (minutes between 0 and 1440),
  from_km double precision not null check (from_km >= 0),
  to_km double precision not null check (to_km >= from_km),
  headwind double precision,
  weather jsonb,
  unique (user_id, client_id)
);
create index walks_by_route on public.walks (route_id);

-- Stories, photos and places that this person's devices looked up before.
create table public.lookups (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  key text not null check (length(key) <= 400),
  value jsonb not null check (length(value::text) <= 200000),
  primary key (user_id, key)
);

alter table public.homes enable row level security;
alter table public.profiles enable row level security;
alter table public.routes enable row level security;
alter table public.walks enable row level security;
alter table public.lookups enable row level security;

revoke all on public.homes, public.profiles, public.routes, public.walks, public.lookups from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (name, goal_km) on public.profiles to authenticated;  -- not home_id: that takes a home code
grant select, insert, update on public.routes to authenticated;
grant select, insert, update, delete on public.walks to authenticated;
grant select, insert, update on public.lookups to authenticated;

create policy "own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "change own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "own routes" on public.routes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own walks" on public.walks for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists
    (select 1 from public.routes r where r.id = route_id and r.user_id = (select auth.uid())));
create policy "own lookups" on public.lookups for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- homes has no policies: it is only reached through the functions below.

-- ---------- accounts and homes ----------

create function public.new_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare home uuid;
begin
  insert into public.homes default values returning id into home;
  insert into public.profiles (id, name, home_id)
  values (new.id, left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'name'), ''), 'Walker'), 40), home);
  return new;
end $$;
create trigger new_account after insert on auth.users for each row execute function public.new_account();

create function public.my_home() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('code', h.code, 'street_key', h.street_key,
    'people', (select jsonb_agg(p.name order by p.name) from public.profiles p where p.home_id = h.id))
  from public.profiles me join public.homes h on h.id = me.home_id where me.id = auth.uid()
$$;

create function public.join_home(home_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare home uuid; old uuid;
begin
  select id into home from public.homes where code = upper(regexp_replace(home_code, '[^0-9A-Za-z]', '', 'g'));
  if home is null then raise exception 'There is no home with this code. Check it and try again.'; end if;
  select home_id into old from public.profiles where id = auth.uid();
  if old is null then raise exception 'Log in first.'; end if;
  if old = home then return; end if;
  update public.profiles set home_id = home where id = auth.uid();
  delete from public.homes h where h.id = old and not exists (select 1 from public.profiles where home_id = old);
end $$;

create function public.leave_home() returns void
language plpgsql security definer set search_path = '' as $$
declare home uuid;
begin
  if (select count(*) from public.profiles where home_id = (select home_id from public.profiles where id = auth.uid())) < 2 then
    return;
  end if;
  insert into public.homes default values returning id into home;
  update public.profiles set home_id = home where id = auth.uid();
end $$;

create function public.set_street_key(new_key text) returns void
language sql security definer set search_path = '' as $$
  update public.homes set street_key = nullif(btrim(new_key), '')
  where id = (select home_id from public.profiles where id = auth.uid())
$$;

create function public.home_people(monday text) returns table (name text, week_km double precision, total_km double precision, completed bigint, me boolean)
language sql stable security definer set search_path = '' as $$
  select p.name,
    coalesce((select sum(w.belt_km) from public.walks w where w.user_id = p.id and left(w.at, 10) >= monday), 0),
    coalesce((select sum(w.belt_km) from public.walks w where w.user_id = p.id), 0),
    (select count(*) from public.routes r where r.user_id = p.id and r.completed_at is not null),
    p.id = auth.uid()
  from public.profiles p where p.home_id = (select home_id from public.profiles where id = auth.uid())
  order by 2 desc, 3 desc, 1
$$;

-- ---------- walking together ----------

create function public.joinable() returns table (party uuid, walker text, at_km double precision, title text, emoji text,
  start_name text, end_name text, total_km double precision, points jsonb)
language sql stable security definer set search_path = '' as $$
  select r.party, p.name, r.at_km, r.title, r.emoji, r.start_name, r.end_name, r.total_km, r.points
  from public.routes r join public.profiles p on p.id = r.user_id
  where p.home_id = (select home_id from public.profiles where id = auth.uid())
    and r.party is not null and r.deleted_at is null and r.completed_at is null
    and not exists (select 1 from public.routes m where m.party = r.party and m.user_id = auth.uid() and m.deleted_at is null)
  order by r.id
$$;

create function public.join_party(which uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare found_id bigint;
begin
  select id into found_id from public.routes where party = which and user_id = auth.uid() and deleted_at is null;
  if found_id is not null then return found_id; end if;
  insert into public.routes (user_id, near, start_name, end_name, points, total_km, use_weather, title, emoji, stops, ready_key, party)
  select auth.uid(), r.start_name, r.start_name, r.end_name, r.points, r.total_km, r.use_weather, r.title, r.emoji, r.stops, r.ready_key, r.party
  from public.routes r join public.profiles p on p.id = r.user_id
  where r.party = which and r.deleted_at is null and r.completed_at is null
    and p.home_id = (select home_id from public.profiles where id = auth.uid())
  order by r.id limit 1
  returning id into found_id;
  if found_id is null then raise exception 'Nobody is walking this route any more.'; end if;
  return found_id;
end $$;

create function public.companions(route bigint) returns table (name text, at_km double precision, walking boolean, arrived boolean)
language sql stable security definer set search_path = '' as $$
  select p.name, case when l.live then least(greatest(r.at_km, r.live_at_km), r.total_km) else r.at_km end, l.live, r.completed_at is not null
  from public.routes mine
  join public.routes r on r.party = mine.party and r.user_id <> mine.user_id and r.deleted_at is null
  join public.profiles p on p.id = r.user_id
  cross join lateral (select r.completed_at is null and r.live_at_km is not null and r.live_seen > now() - interval '45 seconds' as live) l
  where mine.id = route and mine.user_id = auth.uid() and mine.deleted_at is null
    and p.home_id = (select home_id from public.profiles where id = auth.uid())
  order by 2 desc, 1
$$;

-- ---------- walks ----------

-- Saves a walk and moves you along, as one step. The phone works out where you end up,
-- so it says where it thought you were: when that is no longer true, it has to work it out again.
create function public.save_walk(route bigint, walk jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare r public.routes; w public.walks; arrived boolean;
begin
  select * into r from public.routes where id = route and user_id = auth.uid() and deleted_at is null for update;
  if not found then raise exception 'This route doesn''t exist any more.'; end if;
  select * into w from public.walks where user_id = auth.uid() and client_id = walk ->> 'client_id';
  if found then return jsonb_build_object('walk', to_jsonb(w), 'again', true); end if;
  if r.completed_at is not null then raise exception 'You already completed this route. Start a new one.'; end if;
  if abs(r.at_km - (walk ->> 'from_km')::double precision) > 1e-6 then return jsonb_build_object('moved', true); end if;
  arrived := (walk ->> 'to_km')::double precision >= r.total_km;
  insert into public.walks (user_id, route_id, client_id, at, source, belt_km, minutes, from_km, to_km, headwind, weather)
  values (auth.uid(), route, walk ->> 'client_id', walk ->> 'at', walk ->> 'source', (walk ->> 'belt_km')::double precision,
    (walk ->> 'minutes')::double precision, r.at_km, least((walk ->> 'to_km')::double precision, r.total_km),
    (walk ->> 'headwind')::double precision, nullif(walk -> 'weather', 'null'::jsonb))
  returning * into w;
  update public.routes set at_km = w.to_km, near = null, live_at_km = null, live_seen = null,
    completed_at = case when arrived then now() end where id = route;
  return jsonb_build_object('walk', to_jsonb(w));
end $$;

create function public.undo_walk(route bigint, walk bigint) returns void
language plpgsql security invoker set search_path = '' as $$
declare w public.walks;
begin
  perform 1 from public.routes where id = route and user_id = auth.uid() and deleted_at is null for update;
  if not found then raise exception 'This route doesn''t exist any more.'; end if;
  select * into w from public.walks where route_id = route order by id desc limit 1;
  if w.id is distinct from walk then raise exception 'Only the latest walk on a route can be undone.'; end if;
  delete from public.walks where id = walk;
  update public.routes set at_km = w.from_km, near = null, completed_at = null where id = route;
end $$;

-- Brings in the routes and walks of the old LoopBand, all or nothing.
create function public.bring_along(old jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare r jsonb; w jsonb; new_id bigint; routes_in int := 0; walks_in int := 0; ids jsonb := '{}';
begin
  if exists (select 1 from public.walks where user_id = auth.uid() and client_id in
      (select e ->> 'client_id' from jsonb_array_elements(old -> 'walks') e)) then
    raise exception 'These walks are already in your account.';
  end if;
  for r in select * from jsonb_array_elements(old -> 'routes') loop
    insert into public.routes (user_id, start_name, end_name, title, emoji, ready_key, points, stops, total_km, at_km, use_weather,
      created_at, completed_at, deleted_at)
    values (auth.uid(), left(r ->> 'start_name', 100), left(r ->> 'end_name', 100), r ->> 'title', r ->> 'emoji', r ->> 'ready_key',
      r -> 'points', nullif(r -> 'stops', 'null'::jsonb), (r ->> 'total_km')::double precision, (r ->> 'at_km')::double precision,
      (r ->> 'use_weather')::boolean, (r ->> 'created_at')::timestamptz, (r ->> 'completed_at')::timestamptz, (r ->> 'deleted_at')::timestamptz)
    returning id into new_id;
    ids := ids || jsonb_build_object(r ->> 'id', new_id);
    routes_in := routes_in + 1;
  end loop;
  -- Oldest first, because the order of the numbers is the order of the walks.
  for w in select e from jsonb_array_elements(old -> 'walks') with ordinality t(e, n) order by n loop
    insert into public.walks (user_id, route_id, client_id, at, source, belt_km, minutes, from_km, to_km, headwind, weather)
    values (auth.uid(), (ids ->> (w ->> 'route_id'))::bigint, w ->> 'client_id', w ->> 'at', w ->> 'source',
      (w ->> 'belt_km')::double precision, (w ->> 'minutes')::double precision, (w ->> 'from_km')::double precision,
      (w ->> 'to_km')::double precision, (w ->> 'headwind')::double precision, nullif(w -> 'weather', 'null'::jsonb));
    walks_in := walks_in + 1;
  end loop;
  return jsonb_build_object('routes', routes_in, 'walks', walks_in);
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.my_home(), public.join_home(text), public.leave_home(), public.set_street_key(text),
  public.home_people(text), public.joinable(), public.join_party(uuid), public.companions(bigint),
  public.save_walk(bigint, jsonb), public.undo_walk(bigint, bigint), public.bring_along(jsonb) to authenticated;
