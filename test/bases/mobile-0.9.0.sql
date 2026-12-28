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
CREATE TABLE offline_files (
      url TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL,
      remote_time INTEGER, remote_size INTEGER, course_id INTEGER, assign_id INTEGER, downloaded_at INTEGER NOT NULL
    );
CREATE TABLE pending_deposits (
      assign_id INTEGER PRIMARY KEY, keep_json TEXT NOT NULL DEFAULT '[]', base_json TEXT NOT NULL DEFAULT '[]',
      state TEXT NOT NULL DEFAULT 'pret', error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
CREATE TABLE pending_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT, assign_id INTEGER NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL,
      size INTEGER NOT NULL, added_at INTEGER NOT NULL
    );
CREATE TABLE scodoc (semestre TEXT PRIMARY KEY, json TEXT NOT NULL, synced_at INTEGER NOT NULL);
CREATE INDEX assignments_due ON assignments(duedate);
CREATE INDEX events_time ON calendar_events(timestart);
CREATE INDEX timetable_start ON timetable(start);
CREATE INDEX offline_files_course ON offline_files(course_id);
CREATE INDEX pending_files_assign ON pending_files(assign_id);
INSERT INTO meta(key,value) VALUES('schema_version','5');
INSERT INTO meta(key,value) VALUES('ical_url','https://ecampus.test/cal/ical/G1-FICTIF/schedule.ics');
INSERT INTO meta(key,value) VALUES('sync_state','');
INSERT INTO meta(key,value) VALUES('sync_started','1798481444');
INSERT INTO meta(key,value) VALUES('ical_synced','1798481444');
INSERT INTO meta(key,value) VALUES('ical_error','');
INSERT INTO meta(key,value) VALUES('scodoc_synced','1798481444');
INSERT INTO meta(key,value) VALUES('scodoc_error','');
INSERT INTO meta(key,value) VALUES('grades_seen','["101/R101/1","101/R102/3","101/SAE11/5"]');
INSERT INTO meta(key,value) VALUES('sync_finished','1798481444');
INSERT INTO meta(key,value) VALUES('sync_error','');
INSERT INTO meta(key,value) VALUES('token_alert','0');
INSERT INTO meta(key,value) VALUES('sync_last','{"reason":"essai","courses":3,"assignments":9,"mine":6,"statuses":6,"contents":3,"events":1,"announcements":2,"notifications":0,"timetable":3,"errors":0}');
INSERT INTO meta(key,value) VALUES('notif_baseline','1798481444');
INSERT INTO meta(key,value) VALUES('notif_prefs','{"assign":["2d","3h"],"exam":["7d"],"news":false,"ann":true,"msg":true}');
INSERT INTO meta(key,value) VALUES('bg_sync_finished','1700000100');
INSERT INTO meta(key,value) VALUES('broadcast_dismissed','["ancien-message"]');
INSERT INTO meta(key,value) VALUES('broadcast_items','[]');
INSERT INTO meta(key,value) VALUES('broadcast_notified','["ancien-message"]');
INSERT INTO meta(key,value) VALUES('broadcast_checked','1700000100');
INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(101,'2026_Cours fictif 1_(RT1R01)','RT1R01',1815761444,'["B1"]');
INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(102,'2026_Cours fictif 2_(RT1R02)','RT1R02',1815761444,'["B1"]');
INSERT INTO courses(id,fullname,shortname,enddate,groups_json) VALUES(103,'2026_Cours fictif 3_(RT1R03)','RT1R03',1815761444,'["B1"]');
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1010,5010,101,'Devoir 1.0','<p>Consigne du devoir 1.0</p>','[]',NULL,1798654244,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481444,1798481444);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1011,5011,101,'Devoir 1.1','<p>Consigne du devoir 1.1</p>','[]',NULL,1798827044,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481444,1798481444);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1012,5012,101,'TP1 groupe A2','<p>Consigne du devoir 1.2</p>','[]',NULL,1798999844,NULL,1,0,3,10485760,'.pdf .zip',1,0,0,1798481444,1798481444);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1020,5020,102,'Devoir 2.0','<p>Consigne du devoir 2.0</p>','[]',NULL,1798654244,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481444,1798481444);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1021,5021,102,'Devoir 2.1','<p>Consigne du devoir 2.1</p>','[]',NULL,1798827044,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481444,1798481444);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1022,5022,102,'TP2 groupe A2','<p>Consigne du devoir 2.2</p>','[]',NULL,1798999844,NULL,1,0,3,10485760,'.pdf .zip',1,0,0,1798481444,1798481444);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1030,5030,103,'Devoir 3.0','<p>Consigne du devoir 3.0</p>','[]',NULL,1798654244,NULL,1,0,3,10485760,'.pdf .zip',1,0,1,1798481444,1798481444);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1031,5031,103,'Devoir 3.1','<p>Consigne du devoir 3.1</p>','[]',NULL,1798827044,NULL,1,0,3,10485760,'image',1,0,1,1798481444,1798481444);
INSERT INTO assignments(id,cmid,course_id,name,intro_html,attachments_json,allowfrom,duedate,cutoff,direct,requires_statement,max_files,max_bytes,filetypes,file_enabled,text_enabled,mine,first_seen,synced_at) VALUES(1032,5032,103,'TP3 groupe A2','<p>Consigne du devoir 3.2</p>','[]',NULL,1798999844,NULL,1,0,3,10485760,'.pdf .zip',1,0,0,1798481444,1798481444);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1010,'new',1,1798481444,'[]',NULL,1798481444);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1011,'new',1,1798481444,'[]',NULL,1798481444);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1020,'new',1,1798481444,'[]',NULL,1798481444);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1021,'new',1,1798481444,'[]',NULL,1798481444);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1030,'new',1,1798481444,'[]',NULL,1798481444);
INSERT INTO submissions(assign_id,status,can_edit,modified,files_json,onlinetext,synced_at) VALUES(1031,'new',1,1798481444,'[]',NULL,1798481444);
INSERT INTO notes(assign_id,body,updated_at) VALUES(1010,'Ma note : l’énoncé, page 3 ; « revoir »
- point 1',1798481444);
INSERT INTO course_contents(course_id,json,synced_at) VALUES(101,'[{"id":1,"name":"Général","summary":"","modules":[{"id":5010,"name":"Un devoir","modname":"assign","url":"https://ecampus.test/mod/assign/view.php?id=5010","desc":"","badge":null,"files":[],"href":null},{"id":9101,"name":"Support de cours","modname":"resource","url":"https://ecampus.test/mod/resource/view.php?id=9101","desc":"","badge":null,"files":[{"name":"support.pdf","size":14,"url":"https://ecampus.test/pluginfile.php/1/mod_resource/content/0/support.pdf","time":1798000000}],"href":null}]}]',1798481444);
INSERT INTO course_contents(course_id,json,synced_at) VALUES(102,'[{"id":1,"name":"Général","summary":"","modules":[{"id":5020,"name":"Un devoir","modname":"assign","url":"https://ecampus.test/mod/assign/view.php?id=5020","desc":"","badge":null,"files":[],"href":null},{"id":9102,"name":"Support de cours","modname":"resource","url":"https://ecampus.test/mod/resource/view.php?id=9102","desc":"","badge":null,"files":[{"name":"support.pdf","size":14,"url":"https://ecampus.test/pluginfile.php/1/mod_resource/content/0/support.pdf","time":1798000000}],"href":null}]}]',1798481444);
INSERT INTO course_contents(course_id,json,synced_at) VALUES(103,'[{"id":1,"name":"Général","summary":"","modules":[{"id":5030,"name":"Un devoir","modname":"assign","url":"https://ecampus.test/mod/assign/view.php?id=5030","desc":"","badge":null,"files":[],"href":null},{"id":9103,"name":"Support de cours","modname":"resource","url":"https://ecampus.test/mod/resource/view.php?id=9103","desc":"","badge":null,"files":[{"name":"support.pdf","size":14,"url":"https://ecampus.test/pluginfile.php/1/mod_resource/content/0/support.pdf","time":1798000000}],"href":null}]}]',1798481444);
INSERT INTO calendar_events(id,name,timestart,course_id,kind,module,url,overdue) VALUES(712,'Devoir 1.0 doit être rendu',1798654244,101,'due','assign','https://ecampus.test/mod/assign/view.php?id=5010',0);
INSERT INTO announcements(id,course_id,subject,message,author,created,modified) VALUES(1301,101,'Annonce fictive','<p>Bonjour</p>','Prof Fictif',1798481444,1798481444);
INSERT INTO announcements(id,course_id,subject,message,author,created,modified) VALUES(1302,102,'Annonce fictive','<p>Bonjour</p>','Prof Fictif',1798481444,1798481444);
INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES('ds-1',1798697444,1798702844,'R1.04','Fondamentaux','DS','Amphi C','DUPONT Alex','Groupe B1');
INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES('sout-1',1798913444,1798918844,'SAE 1.01','Hygiène informatique','Soutenance','Amphi C',NULL,'Groupe B1');
INSERT INTO timetable(uid,start,end,code,title,type,location,teacher,grp) VALUES('td-1',1798589444,1798594844,'R1.04','Fondamentaux','TD','Amphi C','MARTIN Léa','Groupe B1');
INSERT INTO course_alias(course_id,alias) VALUES(101,'Réseaux d’Arthur');
INSERT INTO notif_log(key,sent_at) VALUES('new:1010',1798481444);
INSERT INTO notif_log(key,sent_at) VALUES('new:1011',1798481444);
INSERT INTO notif_log(key,sent_at) VALUES('new:1020',1798481444);
INSERT INTO notif_log(key,sent_at) VALUES('new:1021',1798481444);
INSERT INTO notif_log(key,sent_at) VALUES('new:1030',1798481444);
INSERT INTO notif_log(key,sent_at) VALUES('new:1031',1798481444);
INSERT INTO notif_log(key,sent_at) VALUES('ann:1301',1798481444);
INSERT INTO notif_log(key,sent_at) VALUES('ann:1302',1798481444);
INSERT INTO offline_files(url,name,path,size,remote_time,remote_size,course_id,assign_id,downloaded_at) VALUES('https://ecampus.test/pluginfile.php/1/a.pdf','a.pdf','fichiers/101/a.pdf',12,NULL,NULL,NULL,NULL,1700000000);
INSERT INTO pending_deposits(assign_id,keep_json,base_json,state,error,created_at,updated_at) VALUES(1011,'[]','[]','pret',NULL,1798481444,1798481444);
INSERT INTO pending_files(id,assign_id,name,path,size,added_at) VALUES(1,1011,'rapport.pdf','depots/1011/x.bin',12,1798481444);
INSERT INTO scodoc(semestre,json,synced_at) VALUES('101','{"semestre":{"formsemestre_id":101,"titre_num":"Semestre 1 (fictif)","date_debut":"2026-09-01"},"releve":{"publie":true,"ues":{"UE 1.1":{"titre":"Administrer les réseaux (fictif)","moyenne":{"value":"14.10","moy":"11.90","rang":"4","total":"28"},"ECTS":{"acquis":5}},"UE 1.2":{"titre":"Connecter les entreprises (fictif)","moyenne":{"value":"11.40","moy":"12.30","rang":"15","total":"28"},"ECTS":{"acquis":5}},"UE 1.3":{"titre":"Programmer (fictif)","moyenne":{"value":"9.60","moy":"10.80","rang":"19","total":"28"},"ECTS":{"acquis":0}}},"ressources":{"R101":{"titre":"Cours fictif 1","moyenne":{},"evaluations":[{"id":1,"description":"Contrôle","date":"2026-10-07","coef":"1","note":{"value":"14.00","moy":"12.10"}}]},"R102":{"titre":"Cours fictif 2","moyenne":{},"evaluations":[{"id":3,"description":"TP noté","date":"2026-11-12","coef":"1","note":{"value":"ABS"}},{"id":4,"description":"Examen","coef":"2","note":{"value":"~"}}]},"R103":{"titre":"Cours fictif 3","moyenne":{},"evaluations":[]}},"saes":{"SAE11":{"titre":"Projet fictif","moyenne":{},"evaluations":[{"id":5,"description":"Soutenance","date":"2026-12-02","coef":"1","note":{"value":"11.50","moy":"12.00"}}]}},"semestre":{"numero":1,"annee_universitaire":"2026-2027","notes":{"value":"13.50"},"rang":{"value":"7","total":"28"}}}}',1798481444);
