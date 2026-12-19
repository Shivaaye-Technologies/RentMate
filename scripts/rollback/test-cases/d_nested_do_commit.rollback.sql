begin;
create table rb_d(x int);
do $$ begin commit; end $$;
commit;
