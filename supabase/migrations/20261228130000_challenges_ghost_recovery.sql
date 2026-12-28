-- Recovery codes, the trace of a walk for the ghost, and challenges at home.

-- ---------- a new password without e-mail ----------
-- Supabase's free mail service only writes to the project's own team, so everyone gets a
-- recovery code instead. Only its hash is kept. 64 random bits can't be guessed.

create table public.recovery (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  hash text not null,
  made_at timestamptz not null default now()
);
alter table public.recovery enable row level security;
revoke all on public.recovery from anon, authenticated;

create function public.has_recovery_code() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.recovery where user_id = auth.uid())
$$;

/* Makes a new code, and shows it this once. The old one stops working. */
create function public.new_recovery_code() returns text
language plpgsql security definer set search_path = '' as $$
declare fresh text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12) || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
begin
  insert into public.recovery (user_id, hash) values (auth.uid(), encode(sha256(convert_to(fresh, 'UTF8')), 'hex'))
  on conflict (user_id) do update set hash = excluded.hash, made_at = now();
  return fresh;
end $$;

-- These two are only for the function "reset", which runs with the service role.
create function public.recovery_owner(address text, code text) returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u join public.recovery r on r.user_id = u.id
  where lower(u.email) = lower(btrim(address))
    and r.hash = encode(sha256(convert_to(upper(regexp_replace(code, '[^0-9A-Za-z]', '', 'g')), 'UTF8')), 'hex')
$$;
create function public.finish_recovery(who uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.recovery where user_id = who;
  delete from auth.sessions where user_id = who;  -- log out everywhere
end $$;

-- ---------- the ghost ----------

-- [[seconds, km], ...] during the walk, so that you can race yourself next time.
alter table public.walks add column trace jsonb check (jsonb_typeof(trace) = 'array' and jsonb_array_length(trace) <= 4000);
-- Other people's screens count with this time, so it has to be a real one.
alter table public.walks add constraint walks_real_time check (at::timestamptz is not null and left(at, 10)::date is not null);

create or replace function public.save_walk(route bigint, walk jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare r public.routes; w public.walks; arrived boolean;
begin
  select * into r from public.routes where id = route and user_id = auth.uid() and deleted_at is null for update;
  if not found then raise exception 'This route doesn''t exist any more.'; end if;
  select * into w from public.walks where user_id = auth.uid() and client_id = walk ->> 'client_id';
  if found then return jsonb_build_object('walk', to_jsonb(w) - 'trace', 'again', true); end if;
  if r.completed_at is not null then raise exception 'You already completed this route. Start a new one.'; end if;
  if abs(r.at_km - (walk ->> 'from_km')::double precision) > 1e-6 then return jsonb_build_object('moved', true); end if;
  arrived := (walk ->> 'to_km')::double precision >= r.total_km;
  insert into public.walks (user_id, route_id, client_id, at, source, belt_km, minutes, from_km, to_km, headwind, weather, trace)
  values (auth.uid(), route, walk ->> 'client_id', walk ->> 'at', walk ->> 'source', (walk ->> 'belt_km')::double precision,
    (walk ->> 'minutes')::double precision, r.at_km, least((walk ->> 'to_km')::double precision, r.total_km),
    (walk ->> 'headwind')::double precision, nullif(walk -> 'weather', 'null'::jsonb), nullif(walk -> 'trace', 'null'::jsonb))
  returning * into w;
  update public.routes set at_km = w.to_km, near = null, live_at_km = null, live_seen = null,
    completed_at = case when arrived then now() end where id = route;
  return jsonb_build_object('walk', to_jsonb(w) - 'trace');
end $$;

-- ---------- challenges at home ----------

-- You take part in the weekly challenge from the week in which you joined.
alter table public.profiles add column home_since timestamptz not null default now();

create or replace function public.join_home(home_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare home uuid; old uuid;
begin
  select id into home from public.homes where code = upper(regexp_replace(home_code, '[^0-9A-Za-z]', '', 'g'));
  if home is null then raise exception 'There is no home with this code. Check it and try again.'; end if;
  select home_id into old from public.profiles where id = auth.uid();
  if old is null then raise exception 'Log in first.'; end if;
  if old = home then return; end if;
  update public.profiles set home_id = home, home_since = now() where id = auth.uid();
  delete from public.homes h where h.id = old and not exists (select 1 from public.profiles where home_id = old);
end $$;

create or replace function public.leave_home() returns void
language plpgsql security definer set search_path = '' as $$
declare home uuid;
begin
  if (select count(*) from public.profiles where home_id = (select home_id from public.profiles where id = auth.uid())) < 2 then
    return;
  end if;
  insert into public.homes default values returning id into home;
  update public.profiles set home_id = home, home_since = now() where id = auth.uid();
end $$;

-- A race: the first to walk target_km from now on, or, with a party, the first to
-- reach target_km on the route that they walk together.
create table public.races (
  id bigint generated always as identity primary key,
  home_id uuid not null references public.homes (id) on delete cascade,
  target_km double precision not null check (target_km > 0 and target_km < 50000),
  party uuid,
  place text check (length(place) between 1 and 100),
  started_at timestamptz not null default now(),
  check ((party is null) = (place is null))
);
create index races_by_home on public.races (home_id);
alter table public.races enable row level security;
revoke all on public.races from anon, authenticated;  -- only through the functions below

/* How far everyone in a race is, and when they finished. For the functions below only. */
create function public.race_state(which bigint) returns table (user_id uuid, name text, km double precision, finished_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with race as (select * from public.races where id = which),
  steps as (
    select w.user_id, w.at::timestamptz as at, w.to_km, sum(w.belt_km) over (partition by w.user_id order by w.at::timestamptz, w.id) as walked, r.party
    from public.walks w join public.routes r on r.id = w.route_id join public.profiles p on p.id = w.user_id
    where p.home_id = (select home_id from race) and w.at::timestamptz > (select started_at from race)
      and ((select party from race) is null or (r.party = (select party from race) and r.deleted_at is null)))
  select p.id, p.name,
    case when race.party is null then coalesce((select max(walked) from steps s where s.user_id = p.id), 0)
      else (select max(r.at_km) from public.routes r where r.user_id = p.id and r.party = race.party and r.deleted_at is null) end,
    (select min(s.at) from steps s where s.user_id = p.id
      and case when race.party is null then s.walked else s.to_km end >= race.target_km - 1e-6)
  from race join public.profiles p on p.home_id = race.home_id
  where race.party is null or exists (select 1 from public.routes r where r.user_id = p.id and r.party = race.party and r.deleted_at is null)
$$;

/* Who won the finished weeks, and all races. today is the walker's own date. */
create function public.challenges(today date) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select home_id from public.profiles where id = auth.uid()),
  people as (select p.id, p.name, date_trunc('week', p.home_since)::date as since from public.profiles p join me on me.home_id = p.home_id),
  sums as (
    select p.id, p.name, date_trunc('week', left(w.at, 10)::date)::date as week, sum(w.belt_km) as km
    from people p join public.walks w on w.user_id = p.id
    where date_trunc('week', left(w.at, 10)::date)::date >= p.since group by 1, 2, 3),
  ranked as (select *, rank() over (partition by week order by km desc) as place from sums
    where week < date_trunc('week', today)::date and (select count(*) from people where since <= week) > 1)
  select jsonb_build_object(
    'weeks', coalesce((select jsonb_agg(jsonb_build_object('week', week, 'name', name, 'me', id = auth.uid(), 'km', km) order by week desc, name) from ranked where place = 1), '[]'),
    'races', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'target_km', r.target_km, 'place', r.place, 'started_at', r.started_at,
        'people', (select coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'me', s.user_id = auth.uid(), 'km', s.km, 'finished_at', s.finished_at)
          order by s.finished_at nulls last, s.km desc, s.name), '[]') from public.race_state(r.id) s)) order by r.id desc)
      from public.races r join me on me.home_id = r.home_id), '[]'))
$$;

create function public.start_race(target double precision) returns void
language plpgsql security definer set search_path = '' as $$
declare home uuid := (select home_id from public.profiles where id = auth.uid());
begin
  if (select count(*) from public.profiles where home_id = home) < 2 then raise exception 'You need someone in your home to race against.'; end if;
  if target is null or target < 1 or target > 500 then raise exception 'Choose a distance between 1 and 500 km.'; end if;
  if (select count(*) from public.races where home_id = home and started_at > now() - interval '1 day') >= 5 then
    raise exception 'There are five new races already today. Finish one first.'; end if;
  insert into public.races (home_id, target_km) values (home, target);
end $$;

create function public.start_place_race(route bigint, place text, km double precision) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.routes; home uuid := (select home_id from public.profiles where id = auth.uid());
begin
  select * into r from public.routes where id = route and user_id = auth.uid() and deleted_at is null;
  if r.party is null or (select count(*) from public.routes o join public.profiles p on p.id = o.user_id
      where o.party = r.party and o.deleted_at is null and p.home_id = home) < 2 then
    raise exception 'Nobody else walks this route with you yet.'; end if;
  if km is null or km <= 0 or km > r.total_km then raise exception 'This place isn''t on the route.'; end if;
  if exists (select 1 from public.routes o join public.profiles p on p.id = o.user_id
      where o.party = r.party and o.deleted_at is null and p.home_id = home and o.at_km >= km - 1e-6) then
    raise exception 'Someone already passed this place. Choose one further on.'; end if;
  if (select count(*) from public.races where home_id = home and started_at > now() - interval '1 day') >= 5 then
    raise exception 'There are five new races already today. Finish one first.'; end if;
  insert into public.races (home_id, target_km, party, place) values (home, km, r.party, btrim(place));
end $$;

create function public.cancel_race(which bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.races where id = which and home_id = (select home_id from public.profiles where id = auth.uid())) then return; end if;
  if exists (select 1 from public.race_state(which) where finished_at is not null) then raise exception 'This race is already won.'; end if;
  delete from public.races where id = which;
end $$;

revoke execute on function public.has_recovery_code(), public.new_recovery_code(), public.recovery_owner(text, text), public.finish_recovery(uuid),
  public.race_state(bigint), public.challenges(date), public.start_race(double precision),
  public.start_place_race(bigint, text, double precision), public.cancel_race(bigint) from public, anon, authenticated;
grant execute on function public.has_recovery_code(), public.new_recovery_code(), public.challenges(date), public.start_race(double precision),
  public.start_place_race(bigint, text, double precision), public.cancel_race(bigint) to authenticated;
grant execute on function public.recovery_owner(text, text), public.finish_recovery(uuid) to service_role;
