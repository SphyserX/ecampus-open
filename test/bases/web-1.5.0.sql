CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE courses (
    id INTEGER PRIMARY KEY, fullname TEXT NOT NULL, shortname TEXT, enddate INTEGER, groups_json TEXT NOT NULL DEFAULT '[]'
  );
CREATE TABLE assignments (
    id INTEGER PRIMARY KEY, cmid INTEGER, course_id INTEGER NOT NULL REFERENCES courses(id),
    name TEXT NOT NULL, intro_html TEXT NOT NULL DEFAULT '', attachments_json TEXT NOT NULL DEFAULT '[]',
    allowfrom INTEGER, duedate INTEGER, cutoff INTEGER,
    direct INTEGER NOT NULL DEFAULT 1, requires_statement INTEGER NOT NULL DEFAULT 0,
    max_files INTEGER, max_bytes INTEGER, filetypes TEXT, file_enabled INTEGER NOT NULL DEFAULT 0, text_enabled INTEGER NOT NULL DEFAULT 0,
    mine INTEGER NOT NULL DEFAULT 1, first_seen INTEGER NOT NULL, synced_at INTEGER NOT NULL
  );
CREATE TABLE submissions (
    assign_id INTEGER PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE,
    status TEXT NOT NULL, can_edit INTEGER NOT NULL DEFAULT 0, modified INTEGER,
    files_json TEXT NOT NULL DEFAULT '[]', onlinetext TEXT, synced_at INTEGER NOT NULL
  );
CREATE TABLE notes (
    assign_id INTEGER PRIMARY KEY, body TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL
  );
CREATE TABLE course_contents (
    course_id INTEGER PRIMARY KEY REFERENCES courses(id), json TEXT NOT NULL, synced_at INTEGER NOT NULL
  );
CREATE TABLE calendar_events (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, timestart INTEGER NOT NULL, course_id INTEGER, kind TEXT,
    module TEXT, url TEXT, overdue INTEGER NOT NULL DEFAULT 0
  );
CREATE TABLE grades (
    course_id INTEGER PRIMARY KEY REFERENCES courses(id), json TEXT NOT NULL, synced_at INTEGER NOT NULL
  );
CREATE TABLE announcements (
    id INTEGER PRIMARY KEY, course_id INTEGER NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL DEFAULT '',
    author TEXT, created INTEGER, modified INTEGER
  );
CREATE TABLE notifications (
    id INTEGER PRIMARY KEY, subject TEXT NOT NULL, url TEXT, created INTEGER, is_read INTEGER NOT NULL DEFAULT 0
  );
CREATE TABLE timetable (
    uid TEXT PRIMARY KEY, start INTEGER NOT NULL, end INTEGER NOT NULL, code TEXT, title TEXT NOT NULL,
    type TEXT, location TEXT, teacher TEXT, grp TEXT
  );
CREATE TABLE course_alias (course_id INTEGER PRIMARY KEY, alias TEXT NOT NULL);
CREATE TABLE notif_log (key TEXT PRIMARY KEY, sent_at INTEGER NOT NULL);
CREATE TABLE push_subs (
    endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL
  );
CREATE TABLE scodoc (semestre TEXT PRIMARY KEY, json TEXT NOT NULL, synced_at INTEGER NOT NULL);
CREATE INDEX assignments_due ON assignments(duedate);
CREATE INDEX events_time ON calendar_events(timestart);
CREATE INDEX timetable_start ON timetable(start);
INSERT INTO meta(key,value) VALUES('schema_version','1');
INSERT INTO meta(key,value) VALUES('ecampus_token','0123456789abcdef0123456789abcdef');
INSERT INTO meta(key,value) VALUES('ical_url','https://ecampus.test/cal/ical/G1-FICTIF/schedule.ics');
INSERT INTO meta(key,value) VALUES('scodoc_user','etudiant');
INSERT INTO meta(key,value) VALUES('scodoc_pass','v2.100000.kn_UQIS18yZeTcdn-m2Xkw.Wrkhg-oCB3PlAjCQ.rgds35cgKrnepCDKjO2oeNBJM1LgFyCoIIakhL1dvtsP7O0');
INSERT INTO meta(key,value) VALUES('scodoc_blocked','');
INSERT INTO meta(key,value) VALUES('notes_on','1');
INSERT INTO meta(key,value) VALUES('renew_token','1');
INSERT INTO meta(key,value) VALUES('sync_state','');
INSERT INTO meta(key,value) VALUES('sync_started','1798481443');
INSERT INTO meta(key,value) VALUES('ical_synced','1798481443');
INSERT INTO meta(key,value) VALUES('ical_error','');
INSERT INTO meta(key,value) VALUES('scodoc_host','127.0.0.1:37623');
INSERT INTO meta(key,value) VALUES('scodoc_base','https://ecampus.test/scodoc');
INSERT INTO meta(key,value) VALUES('scodoc_synced','1798481443');
INSERT INTO meta(key,value) VALUES('scodoc_error','');
INSERT INTO meta(key,value) VALUES('sync_finished','1798481443');
INSERT INTO meta(key,value) VALUES('sync_error','');
INSERT INTO meta(key,value) VALUES('renew_error','');
INSERT INTO meta(key,value) VALUES('token_alert','0');
INSERT INTO meta(key,value) VALUES('sync_last','{"reason":"manual","courses":3,"assignments":9,"mine":6,"statuses":6,"contents":3,"timetable":3,"events":1,"grades":3,"announcements":2,"notifications":0,"errors":0,"scodoc":1}');
INSERT INTO meta(key,value) VALUES('notif_prefs','{"assign":["2d","3h"],"exam":["7d"],"news":false,"ann":true,"msg":true}');
INSERT INTO meta(key,value) VALUES('push_seal','v2.100000.-tkNusJm_EXSrQvteMOy1A.Ks4CfQ-U9zVt6kXn.oGOfjfpEpiC3FQlxJ5pwOFx-TeY');
INSERT INTO meta(key,value) VALUES('notif_baseline','1798481443');
INSERT INTO meta(key,value) VALUES('notif_baseline_ann','1798481443');
INSERT INTO meta(key,value) VALUES('vapid','{"publicKey":"BLXmmn52Af7xopP69ha9ZMoHBR-WbRjYXqJWSQ_-sQ73KIp6n6yd84n-uRrJe2DpIj5eKwvhcUmcGTNDBP02SDo","privateJwk":{"kty":"EC","crv":"P-256","x":"teaafnYB_vGik_r2Fr1kygcFH5ZtGNheolZJD_6xDvc","y":"KIp6n6yd84n-uRrJe2DpIj5eKwvhcUmcGTNDBP02SDo","d":"ZeME_wmaRZDZ0COlFO8yjWnpPYjzHqLmmEnbVKRUJXY"}}');
INSERT INTO meta(key,value) VALUES('session_key','yC63zLfuWQawubHp8rUIGOX01hp8J_7xySot_7K1E7g');
INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(101,'2026_Cours fictif 1_(RT1R01)','RT1R01',1815761443,'["B1"]');
INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(102,'2026_Cours fictif 2_(RT1R02)','RT1R02',1815761443,'["B1"]');
INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(103,'2026_Cours fictif 3_(RT1R03)','RT1R03',1815761443,'["B1"]');
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1010,5010,101,'Devoir 1.0','<p>Consigne du devoir 1.0</p>','[]',NULL,1798654243,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481443,1798481443);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1011,5011,101,'Devoir 1.1','<p>Consigne du devoir 1.1</p>','[]',NULL,1798827043,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481443,1798481443);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1012,5012,101,'TP1 groupe A2','<p>Consigne du devoir 1.2</p>','[]',NULL,1798999843,NULL,1,0,3,10485760,'.pdf .zip',1,0,0,1798481443,1798481443);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1020,5020,102,'Devoir 2.0','<p>Consigne du devoir 2.0</p>','[]',NULL,1798654243,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481443,1798481443);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1021,5021,102,'Devoir 2.1','<p>Consigne du devoir 2.1</p>','[]',NULL,1798827043,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481443,1798481443);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1022,5022,102,'TP2 groupe A2','<p>Consigne du devoir 2.2</p>','[]',NULL,1798999843,NULL,1,0,3,10485760,'.pdf .zip',1,0,0,1798481443,1798481443);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1030,5030,103,'Devoir 3.0','<p>Consigne du devoir 3.0</p>','[]',NULL,1798654243,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481443,1798481443);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1031,5031,103,'Devoir 3.1','<p>Consigne du devoir 3.1</p>','[]',NULL,1798827043,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481443,1798481443);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1032,5032,103,'TP3 groupe A2','<p>Consigne du devoir 3.2</p>','[]',NULL,1798999843,NULL,1,0,3,10485760,'.pdf .zip',1,0,0,1798481443,1798481443);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1010,'new',1,1798481443,'[]',NULL,1798481443);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1011,'new',1,1798481443,'[]',NULL,1798481443);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1020,'new',1,1798481443,'[]',NULL,1798481443);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1021,'new',1,1798481443,'[]',NULL,1798481443);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1030,'new',1,1798481443,'[]',NULL,1798481443);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1031,'new',1,1798481443,'[]',NULL,1798481443);
INSERT INTO notes(assign_id,body,updated_at) VALUES(1010,'Ma note : l’énoncé, page 3 ; « revoir »
- point 1',1700000000);
INSERT INTO course_contents(course_id,json,synced_at) VALUES(101,'[{"id":1,"name":"Général","summary":"","modules":[{"id":5010,"name":"Un devoir","modname":"assign","url":"https://ecampus.test/mod/assign/view.php?id=5010","desc":"","badge":null,"files":[],"href":null},{"id":9101,"name":"Support de cours","modname":"resource","url":"https://ecampus.test/mod/resource/view.php?id=9101","desc":"","badge":null,"files":[{"name":"support.pdf","size":12,"url":"https://ecampus.test/pluginfile.php/1/mod_resource/content/0/support.pdf","time":1798481443}],"href":null}]}]',1798481443);
INSERT INTO course_contents(course_id,json,synced_at) VALUES(102,'[{"id":1,"name":"Général","summary":"","modules":[{"id":5020,"name":"Un devoir","modname":"assign","url":"https://ecampus.test/mod/assign/view.php?id=5020","desc":"","badge":null,"files":[],"href":null},{"id":9102,"name":"Support de cours","modname":"resource","url":"https://ecampus.test/mod/resource/view.php?id=9102","desc":"","badge":null,"files":[{"name":"support.pdf","size":12,"url":"https://ecampus.test/pluginfile.php/1/mod_resource/content/0/support.pdf","time":1798481443}],"href":null}]}]',1798481443);
INSERT INTO course_contents(course_id,json,synced_at) VALUES(103,'[{"id":1,"name":"Général","summary":"","modules":[{"id":5030,"name":"Un devoir","modname":"assign","url":"https://ecampus.test/mod/assign/view.php?id=5030","desc":"","badge":null,"files":[],"href":null},{"id":9103,"name":"Support de cours","modname":"resource","url":"https://ecampus.test/mod/resource/view.php?id=9103","desc":"","badge":null,"files":[{"name":"support.pdf","size":12,"url":"https://ecampus.test/pluginfile.php/1/mod_resource/content/0/support.pdf","time":1798481443}],"href":null}]}]',1798481443);
INSERT INTO calendar_events(id,name,timestart,course_id,kind,module,url,overdue) VALUES(712,'Devoir 1.0 doit être rendu',1798654243,101,'due','assign','https://ecampus.test/mod/assign/view.php?id=5010',0);
INSERT INTO grades(course_id,json,synced_at) VALUES(101,'{"items":[],"total":null}',1798481443);
INSERT INTO grades(course_id,json,synced_at) VALUES(102,'{"items":[],"total":null}',1798481443);
INSERT INTO grades(course_id,json,synced_at) VALUES(103,'{"items":[],"total":null}',1798481443);
INSERT INTO announcements(id,course_id,subject,message,author,created,modified) VALUES(1301,101,'Annonce fictive','<p>Bonjour</p>','Prof Fictif',1798481443,1798481443);
INSERT INTO announcements(id,course_id,subject,message,author,created,modified) VALUES(1302,102,'Annonce fictive','<p>Bonjour</p>','Prof Fictif',1798481443,1798481443);
INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES('ds-1',1798697443,1798702843,'R1.04','Fondamentaux','DS','Amphi C','DUPONT Alex','Groupe B1');
INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES('sout-1',1798913443,1798918843,'SAE 1.01','Hygiène informatique','Soutenance','Amphi C',NULL,'Groupe B1');
INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES('td-1',1798589443,1798594843,'R1.04','Fondamentaux','TD','Amphi C','MARTIN Léa','Groupe B1');
INSERT INTO course_alias(course_id,alias) VALUES(101,'Réseaux d’Arthur');
INSERT INTO notif_log(key,sent_at) VALUES('new:1010',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('new:1020',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('new:1030',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('new:1011',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('new:1021',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('new:1031',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('new:1012',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('new:1022',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('new:1032',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('ann:1301',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('ann:1302',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('remind:1010:1798654243:j2',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('remind:1020:1798654243:j2',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('remind:1030:1798654243:j2',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('exam:ds-1:1798697443:j7',1798481443);
INSERT INTO notif_log(key,sent_at) VALUES('exam:sout-1:1798913443:j7',1798481443);
INSERT INTO push_subs(endpoint,p256dh,auth,created_at) VALUES('https://push.example/appareil-1','cle-publique','secret-auth',1798481443);
INSERT INTO scodoc(semestre,json,synced_at) VALUES('101','{"semestre":{"formsemestre_id":101,"titre_num":"Semestre 1 (fictif)","date_debut":"2026-09-01"},"releve":{"publie":true,"ues":{},"ressources":{"R101":{"titre":"Cours fictif 1","moyenne":{},"evaluations":[{"id":1,"description":"Contrôle","coef":"1","note":{"value":"14.00"}}]}},"saes":{},"semestre":{"numero":1,"annee_universitaire":"2026-2027","notes":{"value":"13.50"}}}}',1798481443);
