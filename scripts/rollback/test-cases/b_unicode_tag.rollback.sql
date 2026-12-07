begin;
create table rb_b(x int);
select $é$ ' $é$;
commit;
create table rb_b2(x int);
select ' ';
commit;
