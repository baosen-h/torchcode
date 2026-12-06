"""Persist the topic graph and an owner's selected exploration frontier."""

from threading import RLock

import real_ladybug as ladybug

from api.universe_coach import CATALOG_DATA, FRONTIER_LIMIT, FRONTIER_TOPICS, TOPICS

INITIAL_FRONTIER = ("state-design", "retrieval-evals", "agent-recovery")


class TopicGraph:
    def __init__(self, path):
        self.path = path
        self.lock = RLock()
        self.database = None

    def connection(self):
        if self.database is None:
            self.database = ladybug.Database(self.path, buffer_pool_size=64 * 1024**2, max_num_threads=2)
            try:
                self.initialize()
            except Exception:
                self.close()
                raise
        return ladybug.Connection(self.database, num_threads=2)

    def close(self):
        with self.lock:
            if self.database is not None:
                self.database.close()
                self.database = None

    def initialize(self):
        links = [{"source": source, "target": target, "planned": planned}
                 for planned, pairs in [(False, CATALOG_DATA["edges"]), (True, CATALOG_DATA["frontier_edges"])]
                 for source, target in pairs]
        with ladybug.Connection(self.database, num_threads=2) as connection:
            connection.execute("CREATE NODE TABLE IF NOT EXISTS Topic(id STRING PRIMARY KEY, rank INT64)")
            connection.execute("CREATE REL TABLE IF NOT EXISTS Adjacent(FROM Topic TO Topic, planned BOOL)")
            connection.execute("BEGIN TRANSACTION")
            connection.execute("UNWIND $ids AS id MERGE (t:Topic {id: id})", {"ids": list(TOPICS)})
            connection.execute("MATCH ()-[edge:Adjacent]->() DELETE edge")
            connection.execute(
                "UNWIND $links AS link MATCH (a:Topic {id:link.source}), (b:Topic {id:link.target}) "
                "CREATE (a)-[:Adjacent {planned:link.planned}]->(b)", {"links": links})
            connection.execute("COMMIT")
        with ladybug.Connection(self.database, num_threads=2) as connection:
            ranks = connection.execute("MATCH (t:Topic) WHERE t.rank IS NOT NULL RETURN t.id LIMIT 1").get_all()
        if not ranks:
            self.save_frontier(INITIAL_FRONTIER)

    def get_graph(self, include_private):
        with self.lock, self.connection() as connection:
            edges = connection.execute(
                "MATCH (a:Topic)-[edge:Adjacent]->(b:Topic) RETURN a.id, b.id, edge.planned ORDER BY a.id, b.id"
            ).get_all()
            ranks = connection.execute(
                "MATCH (t:Topic) WHERE t.rank IS NOT NULL RETURN t.id ORDER BY t.rank"
            ).get_all() if include_private else []
        return {"edges": [[source, target] for source, target, planned in edges if not planned],
                "frontier_edges": [[source, target] for source, target, planned in edges if planned],
                "recommended": [row[0] for row in ranks if row[0] in FRONTIER_TOPICS]}

    def save_frontier(self, candidates):
        if len(set(candidates)) != len(candidates) or not 1 <= len(candidates) <= FRONTIER_LIMIT:
            raise ValueError("Invalid frontier candidates")
        if any(candidate not in FRONTIER_TOPICS for candidate in candidates):
            raise ValueError("Unknown frontier topic")
        ranks = [{"id": identifier, "rank": index} for index, identifier in enumerate(candidates)]
        with self.lock, self.connection() as connection:
            connection.execute("BEGIN TRANSACTION")
            connection.execute("MATCH (t:Topic) SET t.rank = NULL")
            connection.execute(
                "UNWIND $ranks AS row MATCH (t:Topic {id:row.id}) SET t.rank = row.rank", {"ranks": ranks})
            connection.execute("COMMIT")

