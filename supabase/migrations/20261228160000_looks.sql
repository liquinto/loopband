-- Your friends and the people in your home see what your walker wears: on the social page,
-- on the dashboard and on the map. Whoever may see your name there, sees your outfit too.

/* Someone's outfit. Only for the functions below, which decide who may see whom. */
create function public.look_of(who uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(e.key, left(e.value, 20)) from public.lookups l
  cross join lateral jsonb_each_text(case when jsonb_typeof(l.value) = 'object' then l.value else '{}' end) e
  where l.user_id = who and l.key = 'look' and e.key in ('body', 'hat', 'top', 'pack', 'legs', 'friend')
$$;

-- These two give back an extra column, which can't be added to a function that exists.
drop function public.home_people(text), public.companions(bigint);

create function public.home_people(monday text) returns table (name text, week_km double precision, total_km double precision, completed bigint, me boolean, look jsonb)
language sql stable security definer set search_path = '' as $$
  select p.name,
    coalesce((select sum(w.belt_km) from public.walks w where w.user_id = p.id and left(w.at, 10) >= monday), 0),
    coalesce((select sum(w.belt_km) from public.walks w where w.user_id = p.id), 0),
    (select count(*) from public.routes r where r.user_id = p.id and r.completed_at is not null),
    p.id = auth.uid(), public.look_of(p.id)
  from public.profiles p where p.home_id = (select home_id from public.profiles where id = auth.uid())
  order by 2 desc, 3 desc, 1
$$;

create function public.companions(route bigint) returns table (name text, at_km double precision, walking boolean, arrived boolean, look jsonb)
language sql stable security definer set search_path = '' as $$
  select p.name, case when l.live then least(greatest(r.at_km, r.live_at_km), r.total_km) else r.at_km end, l.live, r.completed_at is not null, public.look_of(p.id)
  from public.routes mine
  join public.routes r on r.party = mine.party and r.user_id <> mine.user_id and r.deleted_at is null
  join public.profiles p on p.id = r.user_id
  cross join lateral (select r.completed_at is null and r.live_at_km is not null and r.live_seen > now() - interval '45 seconds' as live) l
  where mine.id = route and mine.user_id = auth.uid() and mine.deleted_at is null
    and p.home_id = (select home_id from public.profiles where id = auth.uid())
  order by 2 desc, 1
$$;

create or replace function public.my_friends() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('code', me.friend_code,
    'friends', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'look', public.look_of(p.id)) order by p.name, p.id) from public.profiles p
      where exists (select 1 from public.friends f where f.a = least(p.id, me.id) and f.b = greatest(p.id, me.id))), '[]'),
    'home', coalesce((select jsonb_agg(p.name order by p.name) from public.profiles p where p.home_id = me.home_id and p.id <> me.id), '[]'))
  from public.profiles me where me.id = auth.uid()
$$;

create or replace function public.feed(before bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if before is null then update public.profiles set social_seen = now() where id = auth.uid(); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', u.name, 'look', public.look_of(p.user_id), 'mine', p.user_id = auth.uid(), 'created_at', p.created_at,
      'walk_at', p.walk_at, 'place', p.place, 'emoji', p.emoji, 'whole', p.whole, 'from_km', p.from_km, 'to_km', p.to_km, 'belt_km', p.belt_km,
      'minutes', p.minutes, 'note', p.note, 'line', p.line, 'cards', p.cards,
      'cheers', (select coalesce(jsonb_agg(c.name order by ch.created_at), '[]') from public.cheers ch join public.profiles c on c.id = ch.user_id where ch.post_id = p.id and ch.user_id <> auth.uid()),
      'cheered', exists (select 1 from public.cheers ch where ch.post_id = p.id and ch.user_id = auth.uid()),
      'comments', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', cu.name, 'look', public.look_of(c.user_id), 'words', c.words, 'created_at', c.created_at,
        'removable', auth.uid() in (c.user_id, p.user_id)) order by c.id), '[]') from public.comments c join public.profiles cu on cu.id = c.user_id where c.post_id = p.id)
    ) order by p.id desc), '[]')
    from (select * from public.posts where user_id in (select id from public.circle()) and (before is null or posts.id < before) order by posts.id desc limit 10) p
    join public.profiles u on u.id = p.user_id);
end $$;

revoke execute on function public.look_of(uuid), public.home_people(text), public.companions(bigint) from public, anon, authenticated;
grant execute on function public.home_people(text), public.companions(bigint) to authenticated;
