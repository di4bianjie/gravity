CREATE TABLE questions(
 id INTEGER PRIMARY KEY AUTOINCREMENT, author_uid INTEGER NOT NULL REFERENCES users(id),
 title TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1, UNIQUE(id,author_uid)
);
CREATE TABLE answers(
 id INTEGER PRIMARY KEY AUTOINCREMENT, question_id INTEGER NOT NULL REFERENCES questions(id),
 author_uid INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE mistake_question_links(
 uid INTEGER NOT NULL REFERENCES users(id), mistake_id INTEGER NOT NULL, question_id INTEGER NOT NULL,
 PRIMARY KEY(mistake_id,question_id),
 FOREIGN KEY(mistake_id,uid) REFERENCES study_mistakes(id,uid),
 FOREIGN KEY(question_id,uid) REFERENCES questions(id,author_uid)
);
CREATE INDEX questions_time ON questions(deleted_at,created_at,id);
CREATE INDEX answers_question ON answers(question_id,deleted_at,created_at,id);
