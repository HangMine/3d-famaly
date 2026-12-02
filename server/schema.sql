CREATE TABLE IF NOT EXISTS families (
    id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS parents (
    id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
    password_hash TEXT NOT NULL, legacy_owner TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS sessions (
    digest TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents,
    mode TEXT NOT NULL CHECK (mode IN ('parent','child')), expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
    digest TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families,
    name TEXT NOT NULL, ride INTEGER NOT NULL DEFAULT 0,
    legacy_id TEXT, UNIQUE(family_id, legacy_id)
);
CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families,
    owner_id TEXT NOT NULL REFERENCES parents, note TEXT NOT NULL, person TEXT NOT NULL,
    occurred TEXT NOT NULL, visibility TEXT NOT NULL CHECK (visibility IN ('private','family')),
    asset_id TEXT REFERENCES assets, created INTEGER NOT NULL,
    legacy_id TEXT, request_id TEXT, shared_at INTEGER, UNIQUE(owner_id, legacy_id), UNIQUE(owner_id, request_id)
);
CREATE INDEX IF NOT EXISTS stories_library ON stories(family_id, occurred DESC, created DESC);
CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY, story_id TEXT REFERENCES stories ON DELETE CASCADE,
    asset_id TEXT REFERENCES assets ON DELETE CASCADE, kind TEXT NOT NULL,
    name TEXT NOT NULL, mime TEXT NOT NULL, position INTEGER NOT NULL, thumb INTEGER NOT NULL,
    index_state TEXT NOT NULL DEFAULT 'pending', next_try INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    CHECK ((story_id IS NULL) <> (asset_id IS NULL))
);
CREATE INDEX IF NOT EXISTS story_media ON media(story_id,position);
CREATE INDEX IF NOT EXISTS asset_media ON media(asset_id,position);
CREATE TABLE IF NOT EXISTS vectors (
    media_id TEXT NOT NULL REFERENCES media ON DELETE CASCADE, frame INTEGER NOT NULL,
    embedding BLOB NOT NULL, PRIMARY KEY(media_id,frame)
);
CREATE TABLE IF NOT EXISTS meadow (
    media_id TEXT PRIMARY KEY REFERENCES media ON DELETE CASCADE, placed INTEGER NOT NULL
);
