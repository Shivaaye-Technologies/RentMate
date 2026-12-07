begin;
create table rb_e(x int);
create procedure rb_commit() language plpgsql as $$ begin commit; end $$;
call rb_commit();
commit;
