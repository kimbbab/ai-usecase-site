-- 글 비밀번호로 수정·삭제 (2026-12-02)
-- Supabase 대시보드 > SQL Editor에 통째로 붙여 넣고 Run 한 번. 여러 번 돌려도 안전합니다.
-- 기존 표(questions·answers·cases)와 글은 바꾸지 않습니다. 비밀번호는 해시(bcrypt)만 따로 저장합니다.

create table if not exists public.post_secrets (
  tbl text not null check (tbl in ('questions','answers','cases')),
  row_id bigint not null,
  pw_hash text not null,
  created_at timestamptz not null default now(),
  primary key (tbl, row_id)
);
alter table public.post_secrets enable row level security; -- 정책 없음 = 밖에서 못 읽고 못 씀
revoke all on public.post_secrets from anon, authenticated;

-- 글 올리기 + 비밀번호 해시 저장을 한 번에
create or replace function public.add_post(p_tbl text, p_row jsonb, p_pw text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  if p_pw is null or length(p_pw) < 4 or length(p_pw) > 72 then raise exception 'bad_pw'; end if;
  if p_tbl = 'questions' then
    insert into questions(title, body, author)
    values (p_row->>'title', coalesce(p_row->>'body',''), coalesce(p_row->>'author','익명'))
    returning to_jsonb(questions.*) into r;
  elsif p_tbl = 'answers' then
    insert into answers(question_key, body, author)
    values (p_row->>'question_key', p_row->>'body', coalesce(p_row->>'author','익명'))
    returning to_jsonb(answers.*) into r;
  elsif p_tbl = 'cases' then
    insert into cases(title, kind, subj, tools, team, score, body, img, author)
    values (p_row->>'title', p_row->>'kind', p_row->>'subj',
            array(select jsonb_array_elements_text(coalesce(p_row->'tools','[]'::jsonb))),
            coalesce(p_row->>'team',''), (p_row->>'score')::numeric, coalesce(p_row->>'body',''),
            p_row->>'img', coalesce(p_row->>'author','익명'))
    returning to_jsonb(cases.*) into r;
  else raise exception 'bad_tbl';
  end if;
  insert into post_secrets(tbl, row_id, pw_hash) values (p_tbl, (r->>'id')::bigint, crypt(p_pw, gen_salt('bf', 8)));
  return r;
end $$;

create or replace function public.check_post_pw(p_tbl text, p_id bigint, p_pw text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  select pw_hash into h from post_secrets where tbl = p_tbl and row_id = p_id;
  if h is null then return 'no_pw'; end if;          -- 비밀번호 없이 올린 예전 글
  if p_pw is null or crypt(p_pw, h) <> h then return 'bad_pw'; end if;
  return 'ok';
end $$;

create or replace function public.edit_post(p_tbl text, p_id bigint, p_pw text, p_row jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s text; r jsonb;
begin
  s := check_post_pw(p_tbl, p_id, p_pw);
  if s <> 'ok' then return jsonb_build_object('error', s); end if;
  if p_tbl = 'questions' then
    update questions set title = p_row->>'title', body = coalesce(p_row->>'body','')
    where id = p_id returning to_jsonb(questions.*) into r;
  elsif p_tbl = 'answers' then
    update answers set body = p_row->>'body' where id = p_id returning to_jsonb(answers.*) into r;
  elsif p_tbl = 'cases' then
    update cases set title = p_row->>'title', kind = p_row->>'kind', subj = p_row->>'subj',
      tools = array(select jsonb_array_elements_text(coalesce(p_row->'tools','[]'::jsonb))),
      team = coalesce(p_row->>'team',''), score = (p_row->>'score')::numeric, body = coalesce(p_row->>'body',''),
      img = case when p_row ? 'img' then p_row->>'img' else img end
    where id = p_id returning to_jsonb(cases.*) into r;
  else return jsonb_build_object('error','bad_tbl');
  end if;
  if r is null then return jsonb_build_object('error','not_found'); end if;
  return jsonb_build_object('ok', true, 'row', r);
end $$;

create or replace function public.delete_post(p_tbl text, p_id bigint, p_pw text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s text;
begin
  s := check_post_pw(p_tbl, p_id, p_pw);
  if s <> 'ok' then return jsonb_build_object('error', s); end if;
  if p_tbl = 'questions' then -- 질문을 지우면 달린 답변도 같이
    delete from post_secrets where tbl = 'answers' and row_id in (select id from answers where question_key = 'q' || p_id);
    delete from answers where question_key = 'q' || p_id;
    delete from questions where id = p_id;
  elsif p_tbl = 'answers' then delete from answers where id = p_id;
  elsif p_tbl = 'cases' then delete from cases where id = p_id;
  else return jsonb_build_object('error','bad_tbl');
  end if;
  delete from post_secrets where tbl = p_tbl and row_id = p_id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.add_post(text, jsonb, text) from public;
revoke all on function public.check_post_pw(text, bigint, text) from public, anon, authenticated;
revoke all on function public.edit_post(text, bigint, text, jsonb) from public;
revoke all on function public.delete_post(text, bigint, text) from public;
grant execute on function public.add_post(text, jsonb, text) to anon;
grant execute on function public.edit_post(text, bigint, text, jsonb) to anon;
grant execute on function public.delete_post(text, bigint, text) to anon;
notify pgrst, 'reload schema';
