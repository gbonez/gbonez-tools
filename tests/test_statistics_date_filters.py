import asyncio
import json
import unittest
from datetime import date
from urllib.parse import urlencode

from fastapi import FastAPI
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from controllers.ride_controller import (
    get_popular_lines_stats,
    get_rides,
    get_transfer_stops_stats,
    get_visited_stops_stats,
)
from models import SubwayRide, get_db


class StatisticsDateFilterTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        SubwayRide.__table__.create(self.engine)
        self.Session = sessionmaker(bind=self.engine)
        with self.Session.begin() as db:
            db.add_all([
                SubwayRide(ride_number=1, line="A", board_stop="First", depart_stop="Second",
                           date=date(2025, 1, 1), transferred=True),
                SubwayRide(ride_number=2, line="B", board_stop="Second", depart_stop="Third",
                           date=date(2025, 1, 15), transferred=True),
                SubwayRide(ride_number=3, line="C", board_stop="Third", depart_stop="Fourth",
                           date=date(2025, 2, 1), transferred=False),
            ])

        self.bound_dates = []

        @event.listens_for(self.engine, "before_execute")
        def capture_date_parameters(conn, clauseelement, multiparams, params, execution_options):
            for value in clauseelement.compile().params.values():
                if isinstance(value, date) or (
                    isinstance(value, str) and value in {"2025-01-01", "2025-01-15"}
                ):
                    self.bound_dates.append(value)

        self.app = FastAPI()
        self.app.get("/rides/")(get_rides)
        self.app.get("/stats/visited-stops")(get_visited_stops_stats)
        self.app.get("/stats/transfer-stops")(get_transfer_stops_stats)
        self.app.get("/stats/popular-lines")(get_popular_lines_stats)

        def test_db():
            with self.Session() as db:
                yield db

        self.app.dependency_overrides[get_db] = test_db

    def tearDown(self):
        self.engine.dispose()

    def request(self, path, **params):
        messages = []
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": urlencode(params).encode(),
            "headers": [],
            "server": ("test", 80),
            "client": ("test", 1234),
        }

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            messages.append(message)

        asyncio.run(self.app(scope, receive, send))
        status = next(message["status"] for message in messages if message["type"] == "http.response.start")
        body = b"".join(message.get("body", b"") for message in messages if message["type"] == "http.response.body")
        return status, json.loads(body)

    def test_inclusive_range_filters_all_endpoints_with_date_parameters(self):
        params = {"start": "2025-01-01", "end": "2025-01-15"}
        expected = {
            "/rides/": lambda body: {ride["line"] for ride in body["rides"]},
            "/stats/visited-stops": lambda body: {item["stop_name"] for item in body},
            "/stats/transfer-stops": lambda body: {item["stop_name"] for item in body},
            "/stats/popular-lines": lambda body: {item["line"] for item in body},
        }
        results = [
            {"A", "B"},
            {"First", "Second", "Third"},
            {"Second", "Third"},
            {"A", "B"},
        ]
        for (path, extract), result in zip(expected.items(), results):
            with self.subTest(path=path):
                self.bound_dates.clear()
                status, body = self.request(path, **params)
                self.assertEqual(status, 200)
                self.assertEqual(extract(body), result)
                self.assertGreaterEqual(len(self.bound_dates), 2)
                self.assertTrue(all(isinstance(value, date) for value in self.bound_dates))

    def test_since_and_invalid_dates(self):
        expected = {
            "/rides/": lambda body: {ride["line"] for ride in body["rides"]},
            "/stats/visited-stops": lambda body: {item["stop_name"] for item in body},
            "/stats/transfer-stops": lambda body: {item["stop_name"] for item in body},
            "/stats/popular-lines": lambda body: {item["line"] for item in body},
        }
        results = [{"B", "C"}, {"Second", "Third", "Fourth"}, {"Third"}, {"B", "C"}]
        for (path, extract), result in zip(expected.items(), results):
            with self.subTest(path=path):
                self.bound_dates.clear()
                status, body = self.request(path, since="2025-01-15")
                self.assertEqual(status, 200)
                self.assertEqual(extract(body), result)
                self.assertTrue(self.bound_dates)
                self.assertTrue(all(isinstance(value, date) for value in self.bound_dates))
                for param in ("since", "start", "end"):
                    status, _ = self.request(path, **{param: "not-a-date"})
                    self.assertEqual(status, 422)

    def test_unfiltered_and_empty_results(self):
        for path in ("/rides/", "/stats/visited-stops", "/stats/transfer-stops", "/stats/popular-lines"):
            with self.subTest(path=path):
                status, body = self.request(path)
                self.assertEqual(status, 200)
                self.assertTrue(body["rides"] if path == "/rides/" else body)
                status, body = self.request(path, start="2024-01-01", end="2024-12-31")
                self.assertEqual(status, 200)
                self.assertEqual(body["rides"] if path == "/rides/" else body, [])


if __name__ == "__main__":
    unittest.main()
