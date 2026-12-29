-- +goose Up

-- The vector index was removed in the previous release; nothing reads these.
-- The vector extension stays: 00001 creates it and dropping it gains nothing.
DROP TABLE IF EXISTS document_chunks;
DROP TABLE IF EXISTS documents;

-- +goose Down
CREATE TABLE documents (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source           text        NOT NULL,
    external_id      text        NOT NULL,
    title            text        NOT NULL DEFAULT '',
    url              text        NOT NULL DEFAULT '',
    content          text        NOT NULL,
    metadata         jsonb       NOT NULL DEFAULT '{}',
    content_hash     text        NOT NULL,
    source_timestamp timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (source, external_id)
);

CREATE INDEX documents_source_idx ON documents (source);

CREATE TABLE document_chunks (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid          NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    chunk_index int           NOT NULL,
    content     text          NOT NULL,
    embedding   vector(1536)  NOT NULL,
    created_at  timestamptz   NOT NULL DEFAULT now(),
    UNIQUE (document_id, chunk_index)
);

CREATE INDEX document_chunks_embedding_idx
    ON document_chunks USING hnsw (embedding vector_cosine_ops);
