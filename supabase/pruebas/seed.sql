select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity;
insert into proveedores (id, nombre, cuit, cbu) overriding system value values (1,'Prov Uno','30-11111111-1','CBU-UNO'),(2,'Prov Dos','30-22222222-2','CBU-DOS');
alter table proveedores alter column id restart with 100;
insert into autorizados (email,nombre,empresa_id,rol,jefe_email,empresas_ver,proveedor_id) values
('admin@x.com','Admin',1,'admin',null,'{}',null),
('ger@x.com','Gerente',1,'gerente',null,'{1}',null),
('jefe@x.com','Jefe',1,'jefe',null,'{}',null),
('e1@x.com','Emp1',1,'empleado','jefe@x.com','{}',null),
('e2@x.com','Emp2',2,'empleado',null,'{}',null),
('cont@x.com','Conta',1,'contadora',null,'{1}',null),
('p1@x.com','Prov1',null,'proveedor',null,'{1}',1),
('p2@x.com','Prov2',null,'proveedor',null,'{2}',2);
insert into auth.users (id,email) values
('00000000-0000-0000-0000-00000000000a','admin@x.com'),('00000000-0000-0000-0000-0000000000a1','ger@x.com'),
('00000000-0000-0000-0000-0000000000b1','jefe@x.com'),('00000000-0000-0000-0000-0000000000e1','e1@x.com'),
('00000000-0000-0000-0000-0000000000e2','e2@x.com'),('00000000-0000-0000-0000-0000000000c1','cont@x.com'),
('00000000-0000-0000-0000-0000000000f1','p1@x.com'),('00000000-0000-0000-0000-0000000000f2','p2@x.com');
-- a stranger not authorized
do $$ begin insert into auth.users (email) values ('hacker@x.com'); raise notice 'FALLA: entró un mail no autorizado'; exception when others then raise notice 'OK: mail no autorizado bloqueado (%)', sqlerrm; end $$;
insert into gastos (id,usuario_id,empresa_id,comercio,monto,foto_path) values
('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1',1,'Cafe E1',100,'00000000-0000-0000-0000-0000000000e1/secret1.jpg'),
('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000e2',2,'Hotel E2',5000,'00000000-0000-0000-0000-0000000000e2/secret2.jpg');
insert into storage.buckets (id,name,public) values ('tickets','tickets',false) on conflict do nothing;
insert into storage.objects (bucket_id,name) values ('tickets','00000000-0000-0000-0000-0000000000e1/secret1.jpg'),('tickets','00000000-0000-0000-0000-0000000000e2/secret2.jpg'),('tickets','constancias/30222222222/x.pdf');
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero) values ('30000000-0000-0000-0000-000000000003',2,2,9999,'F-DOS');
insert into arca_config (id,cuit,clave_privada) values (1,'20123','-----SECRET KEY-----');
select id,email,rol,activo from perfiles order by email;
insert into docs_proveedor (proveedor_id,nombre,path,estado,vence) values (1,'Constancia de inscripción ARCA','00000000-0000-0000-0000-0000000000f1/constancia-seed.jpg','aprobado',current_date+60);
