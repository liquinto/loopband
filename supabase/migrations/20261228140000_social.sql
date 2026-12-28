-- The social page: share a walk or a part of it with your friends and the people in your home.

-- Someone who enters your friend code becomes your friend, both ways.
alter table public.profiles add column friend_code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  add column social_seen timestamptz not null default now();

create table public.friends (
  a uuid not null references public.profiles (id) on delete cascade,
  b uuid not null references public.profiles (id) on delete cascade,
  primary key (a, b),
  check (a < b)
);
create index friends_by_b on public.friends (b);

-- A copy of what was shared, so it stays the same when the walk or route changes later.
create table public.posts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  walk_at text not null,
  place text not null,
  emoji text,
  whole boolean not null,          -- the whole walk, or a part of it
  from_km double precision not null,
  to_km double precision not null check (to_km > from_km),
  belt_km double precision not null,
  minutes double precision,
  note text check (length(note) between 1 and 500),
  line jsonb not null,             -- [[lat, lon], ...]
  cards jsonb not null default '[]',  -- postcards: [{article, name}, ...]; every device looks up the photo itself
  created_at timestamptz not null default now()
);
create index posts_by_user on public.posts (user_id, id);

create table public.cheers (
  post_id bigint not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index cheers_by_user on public.cheers (user_id);

create table public.comments (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  words text not null check (length(words) between 1 and 500),
  created_at timestamptz not null default now()
);
create index comments_by_post on public.comments (post_id, id);
create index comments_by_user on public.comments (user_id);

alter table public.friends enable row level security;
alter table public.posts enable row level security;
alter table public.cheers enable row level security;
alter table public.comments enable row level security;
revoke all on public.friends, public.posts, public.cheers, public.comments from anon, authenticated;  -- only through the functions below

/* Whose posts you see: your own, your friends' and those of the people in your home. */
create function public.circle() returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p where p.home_id = (select home_id from public.profiles where id = auth.uid())
  union select b from public.friends where a = auth.uid()
  union select a from public.friends where b = auth.uid()
$$;

create function public.my_friends() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('code', me.friend_code,
    'friends', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name, p.id) from public.profiles p
      where exists (select 1 from public.friends f where f.a = least(p.id, me.id) and f.b = greatest(p.id, me.id))), '[]'),
    'home', coalesce((select jsonb_agg(p.name order by p.name) from public.profiles p where p.home_id = me.home_id and p.id <> me.id), '[]'))
  from public.profiles me where me.id = auth.uid()
$$;

/* Gives back the name of your new friend. */
create function public.add_friend(code text) returns text
language plpgsql security definer set search_path = '' as $$
declare them public.profiles;
begin
  select * into them from public.profiles where friend_code = upper(regexp_replace(code, '[^0-9A-Za-z]', '', 'g'));
  if not found then raise exception 'There is nobody with this friend code. Check it and try again.'; end if;
  if them.id = auth.uid() then raise exception 'This is your own code. Give it to a friend.'; end if;
  insert into public.friends (a, b) values (least(them.id, auth.uid()), greatest(them.id, auth.uid())) on conflict do nothing;
  return them.name;
end $$;

create function public.remove_friend(who uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.friends where a = least(who, auth.uid()) and b = greatest(who, auth.uid())
$$;

/* The old code stops working. Friends you have stay. */
create function public.new_friend_code() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set friend_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)) where id = auth.uid()
$$;

/* from_km and to_km are distances on the route, within the walk. */
create function public.share_walk(walk bigint, from_km double precision, to_km double precision, note text, line jsonb, cards jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare w public.walks; r public.routes; whole boolean; clean jsonb; made bigint;
begin
  select * into w from public.walks where id = walk and user_id = auth.uid();
  if not found then raise exception 'This walk doesn''t exist any more.'; end if;
  select * into r from public.routes where id = w.route_id;
  if from_km is null or to_km is null or from_km < w.from_km - 0.001 or to_km > w.to_km + 0.001 or to_km - from_km < 0.005 then
    raise exception 'Choose a part of this walk.'; end if;
  if length(btrim(note)) > 500 then raise exception 'Keep your message under 500 characters.'; end if;
  if jsonb_typeof(line) is distinct from 'array' or jsonb_array_length(line) not between 2 and 300 or exists (
      select 1 from jsonb_array_elements(line) p where jsonb_typeof(p) <> 'array' or p <> jsonb_build_array(p -> 0, p -> 1)
        or jsonb_typeof(p -> 0) <> 'number' or jsonb_typeof(p -> 1) <> 'number') then
    raise exception 'The map of this walk isn''t right. Try again.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('article', left(c ->> 'article', 300), 'name', left(c ->> 'name', 100)) order by n), '[]') into clean
    from jsonb_array_elements(cards) with ordinality t(c, n) where n <= 30 and c ->> 'article' <> '' and c ->> 'name' <> '';
  if (select count(*) from public.posts where user_id = auth.uid() and created_at > now() - interval '1 day') >= 30 then
    raise exception 'You shared 30 walks today. Try again tomorrow.'; end if;
  whole := from_km <= w.from_km + 0.001 and to_km >= w.to_km - 0.001;
  insert into public.posts (user_id, walk_at, place, emoji, whole, from_km, to_km, belt_km, minutes, note, line, cards)
  values (auth.uid(), w.at, coalesce(r.title, r.start_name || ' to ' || r.end_name), r.emoji, whole, from_km, to_km,
    case when whole then w.belt_km else w.belt_km * (to_km - from_km) / (w.to_km - w.from_km) end, case when whole then w.minutes end,
    nullif(btrim(note), ''), line, clean) returning id into made;
  return made;
end $$;

create function public.delete_post(post bigint) returns void
language sql security definer set search_path = '' as $$
  delete from public.posts where id = post and user_id = auth.uid()
$$;

/* The newest posts, or the ones before a post. Looking at the newest also clears the number in the menu. */
create function public.feed(before bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if before is null then update public.profiles set social_seen = now() where id = auth.uid(); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', u.name, 'mine', p.user_id = auth.uid(), 'created_at', p.created_at,
      'walk_at', p.walk_at, 'place', p.place, 'emoji', p.emoji, 'whole', p.whole, 'from_km', p.from_km, 'to_km', p.to_km, 'belt_km', p.belt_km,
      'minutes', p.minutes, 'note', p.note, 'line', p.line, 'cards', p.cards,
      'cheers', (select coalesce(jsonb_agg(c.name order by ch.created_at), '[]') from public.cheers ch join public.profiles c on c.id = ch.user_id where ch.post_id = p.id and ch.user_id <> auth.uid()),
      'cheered', exists (select 1 from public.cheers ch where ch.post_id = p.id and ch.user_id = auth.uid()),
      'comments', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', cu.name, 'words', c.words, 'created_at', c.created_at,
        'removable', auth.uid() in (c.user_id, p.user_id)) order by c.id), '[]') from public.comments c join public.profiles cu on cu.id = c.user_id where c.post_id = p.id)
    ) order by p.id desc), '[]')
    from (select * from public.posts where user_id in (select id from public.circle()) and (before is null or posts.id < before) order by posts.id desc limit 10) p
    join public.profiles u on u.id = p.user_id);
end $$;

create function public.cheer(post bigint, yes boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.posts where id = post and user_id in (select id from public.circle())) then raise exception 'This post isn''t there any more.'; end if;
  if yes then insert into public.cheers (post_id, user_id) values (post, auth.uid()) on conflict do nothing;
  else delete from public.cheers where post_id = post and user_id = auth.uid(); end if;
end $$;

create function public.add_comment(post bigint, words text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.posts where id = post and user_id in (select id from public.circle())) then raise exception 'This post isn''t there any more.'; end if;
  if coalesce(length(btrim(words)), 0) not between 1 and 500 then raise exception 'Write something of at most 500 characters.'; end if;
  if (select count(*) from public.comments where user_id = auth.uid() and created_at > now() - interval '1 day') >= 200 then
    raise exception 'You wrote 200 comments today. Try again tomorrow.'; end if;
  insert into public.comments (post_id, user_id, words) values (post, auth.uid(), btrim(words));
end $$;

/* Your own comment, or any comment on your own post. */
create function public.delete_comment(comment bigint) returns void
language sql security definer set search_path = '' as $$
  delete from public.comments c using public.posts p where c.id = comment and p.id = c.post_id and auth.uid() in (c.user_id, p.user_id)
$$;

/* What is new since you last looked: posts by others, and cheers and comments on yours. */
create function public.social_news() returns bigint
language sql stable security definer set search_path = '' as $$
  with me as (select id, social_seen from public.profiles where id = auth.uid())
  select (select count(*) from public.posts p, me where p.created_at > me.social_seen and p.user_id <> me.id and p.user_id in (select id from public.circle()))
    + (select count(*) from public.comments c join public.posts p on p.id = c.post_id, me where p.user_id = me.id and c.user_id <> me.id and c.created_at > me.social_seen)
    + (select count(*) from public.cheers c join public.posts p on p.id = c.post_id, me where p.user_id = me.id and c.user_id <> me.id and c.created_at > me.social_seen)
$$;

revoke execute on function public.circle(), public.my_friends(), public.add_friend(text), public.remove_friend(uuid), public.new_friend_code(),
  public.share_walk(bigint, double precision, double precision, text, jsonb, jsonb), public.delete_post(bigint), public.feed(bigint),
  public.cheer(bigint, boolean), public.add_comment(bigint, text), public.delete_comment(bigint), public.social_news() from public, anon, authenticated;
grant execute on function public.my_friends(), public.add_friend(text), public.remove_friend(uuid), public.new_friend_code(),
  public.share_walk(bigint, double precision, double precision, text, jsonb, jsonb), public.delete_post(bigint), public.feed(bigint),
  public.cheer(bigint, boolean), public.add_comment(bigint, text), public.delete_comment(bigint), public.social_news() to authenticated;
