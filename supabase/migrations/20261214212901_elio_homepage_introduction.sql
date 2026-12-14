-- The verified owner saves this field through the existing revision-checked
-- save_settings action. Only the published paragraph joins the public photos.
alter table elio.settings add constraint homepage_intro_text check (
 not (data ? 'homepage_intro') or (
  jsonb_typeof(data->'homepage_intro') = 'string'
  and char_length(data->>'homepage_intro') between 1 and 240
  and (data->>'homepage_intro') ~ '[^[:space:]]'
 )
);

create or replace function elio.website_photo_data() returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'photos',coalesce(jsonb_object_agg(slot,to_jsonb(p)-'slot'-'updated_at'),'{}'::jsonb),
  'homepage_intro',(select data->>'homepage_intro' from elio.settings where id)
 )
 from elio.website_photos p
$$;
revoke all on function elio.website_photo_data() from public,anon,authenticated,service_role;
