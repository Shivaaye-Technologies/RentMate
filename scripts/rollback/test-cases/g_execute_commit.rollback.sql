begin;
create table rb_g(x int);
do $$ begin execute 'commit'; end $$;
commit;
