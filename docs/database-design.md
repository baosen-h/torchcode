# TorchCode Database Design

The [database evaluation standard](database-evaluation.md) defines how we measure correctness, isolation, recovery, and workload performance.

## Data boundaries

The account SQLite file holds identities, sessions, email codes, invitations, and avatars. Owner, member, and guest workspaces use separate SQLite files. The application selects the workspace before accessing problems, projects, documents, annotations, or wishes.

| Area | Storage | Relationship |
| --- | --- | --- |
| Accounts | `accounts`, `sessions`, `invitations`, `account_invitations`, `account_avatars`, `auth_attempts`, `email_codes` | Separate account database |
| Practice | Built-in catalog, `custom_tasks`, `progress`, `task_titles`, `learning_reviews` | Task ID joins, with built-in references checked by the application |
| Taxonomy | `categories`, `task_categories` | Many-to-many tags. Study plans store ordered items and sections as JSON. |
| Projects and wishes | `projects`, `wishes`, `wish_feedbacks`, `wish_attachments`, `wish_config` | Project orchestration, feedback, attachments, and queue settings |
| Reading | `documents`, `document_categories`, `images` | Workspace topics, original bytes, previews, progress, drawings, and notes |
| Model access | `model_connections` | Encrypted connection configuration in the primary workspace |

Select SQLite on the architecture page to inspect foreign keys, application references, and JSON references.

## Document organization

```mermaid
erDiagram
    DOCUMENT_CATEGORIES o|--o{ DOCUMENTS : "topic"
    DOCUMENT_CATEGORIES {
        text id PK
        text name_zh
        text name_en
        text key_zh UK
        text key_en UK
    }
    DOCUMENTS {
        text id PK
        text category_id FK
        text name "original filename"
        text title_zh
        text title_en
        blob content
        blob preview
        integer page
        integer zoom
    }
```

- Normalize bilingual topic names for uniqueness within each workspace. Use IDs for references and indexes for category and creation-time queries.
- Display the matching localized title, falling back to the original filename. Search both titles, the original filename, and the topic. Keep upload bytes, reading state, and download filename separate.
- The agent sends short excerpts in batches and reuses existing topics and prior suggestions. Apply checks filename, bilingual titles, and category against the preview and writes in a single transaction. Reading position is independent of organization.
- Opening an older workspace adds nullable display titles and the category relation. Existing documents start uncategorized. The update and `schema.documents.bilingual-organization.v1` marker commit together.

## Migrations and performance

Courses sync stable problem IDs in a transaction. Existing problem content and progress retain their IDs. Changelog links resolve to the same problems.

PDF range reads use SQLite incremental BLOB access. Metadata and bytes come from the same read transaction. Full downloads, HEAD requests, and runtimes without the BLOB interface have separate paths. On the deployment server, 120 paired 64 KiB reads from a 24 MiB synthetic file fell from 11.6 ms to 3.0 ms median at the database layer. Responses were byte-identical. The comparison excludes browser, network, and rendering time. A category-first covering index supports lookups, counts, and merges.

| Next change | Trigger |
| --- | --- |
| Versioned SQLite migrations | The next schema change, with an old-workspace upgrade test |
| Server-side document pagination and FTS5 | Measured list or full-text search bottleneck |
| Normalize ordered items into `study_plan_items` | Reverse task lookup, cross-plan maintenance, or concurrent editing |
| Separate large attachments and reading state | Measured capacity, backup-time, or I/O bottleneck |

Inspect separate account, member, and guest snapshots from the SQLite Backup API. Use SQLite directly for scripted checks or open a snapshot in [DBX](https://dbxio.com/cn).
