-- Class rosters use display names. Account emails stay with the login provider.
revoke execute on function public.ks_member_emails(uuid) from public, anon, authenticated;
