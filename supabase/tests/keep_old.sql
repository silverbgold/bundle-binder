-- keeps the functions round7.sql replaces under old_* names, for round7_test.sql to compare with
do $$ declare n text; begin
  foreach n in array array['brick_board','my_brick','buyer_exposure'] loop
    execute replace(replace(pg_get_functiondef((select oid from pg_proc where proname = n and pronamespace = 'public'::regnamespace)), 'public.' || n || '(', 'public.old_' || n || '('), ' buyer_exposure(', ' old_buyer_exposure(');
  end loop;
end $$;
