-- 보안 보강 (2026-12-08)
-- Supabase 대시보드 > SQL Editor에 통째로 붙여 넣고 Run 한 번. 여러 번 돌려도 안전합니다. 기존 글은 바꾸지 않습니다.
-- 사이트 화면에 보이는 공개 키로 DB에 바로 글을 넣는 길이 있어서, 사이트 서버 검사와 같은 규칙을 DB에도 겁니다.

-- 1) 사례 그림: 사진 data 주소 형식 전체가 맞을 때만 저장 (앞에 코드를 붙인 값 거절)
alter table public.cases drop constraint if exists cases_img_safe;
alter table public.cases add constraint cases_img_safe
  check (img is null or (length(img) <= 450000 and img ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$')) not valid;

-- 2) 글자 수 상한 (서버와 같은 기준). 아주 큰 글로 DB를 채우는 것을 막음
alter table public.questions drop constraint if exists questions_len;
alter table public.questions add constraint questions_len
  check (length(title) <= 120 and length(coalesce(body,'')) <= 3000 and length(coalesce(author,'')) <= 20) not valid;
alter table public.answers drop constraint if exists answers_len;
alter table public.answers add constraint answers_len
  check (length(question_key) <= 140 and length(body) <= 3000 and length(coalesce(author,'')) <= 20) not valid;
alter table public.cases drop constraint if exists cases_len;
alter table public.cases add constraint cases_len
  check (length(title) <= 120 and length(coalesce(body,'')) <= 5000 and length(coalesce(author,'')) <= 20
         and length(coalesce(team,'')) <= 40) not valid;
