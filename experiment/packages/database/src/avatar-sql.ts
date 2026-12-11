const MEDIA_PREFIX = "/media/";

const shownSource = (alias: string) => `CASE
    WHEN ${alias}.avatar_source = 'uploaded' AND ${alias}.uploaded_avatar <> '' THEN 'uploaded'
    WHEN ${alias}.avatar_source = 'provider' AND ${alias}.avatar_url <> '' THEN 'provider'
    WHEN ${alias}.avatar_source = 'gravatar' AND ${alias}.email <> '' THEN 'gravatar'
    WHEN ${alias}.avatar_url <> '' THEN 'provider'
    WHEN ${alias}.email <> '' THEN 'gravatar'
    ELSE 'none'
  END`;

export const avatarColumns = (
  alias: string,
  names: { readonly gravatar: string; readonly url: string }
) => `
  CASE ${shownSource(alias)}
    WHEN 'uploaded' THEN '${MEDIA_PREFIX}' || ${alias}.uploaded_avatar
    WHEN 'provider' THEN ${alias}.avatar_url
    ELSE ''
  END AS ${names.url},
  (${shownSource(alias)}) = 'gravatar' AS ${names.gravatar}`;
