begin;
create table rb_c(x int);
select 1 as é$$;
select $q$commit$q$ \gexec
select 1 as é$$;
commit;
