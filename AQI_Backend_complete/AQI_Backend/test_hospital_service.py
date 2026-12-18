"""Offline tests for the hospital lookup (network calls are mocked).

Run:  python test_hospital_service.py
"""
import unittest
from unittest.mock import MagicMock, patch

import requests

from services import hospital_service as hs

# Hubballi -> Dharwad corridor (roughly west-north-west)
ROUTE = [(15.3647, 75.1240), (15.4000, 75.0900), (15.4589, 75.0078)]

ELEMENTS = [
    {"type": "node", "id": 1, "lat": 15.3650, "lon": 75.1250,
     "tags": {"name": "KIMS Hospital", "emergency": "yes", "phone": "+91 836 237 0000; +91 836 111",
              "operator:type": "government", "addr:street": "Vidyanagar", "addr:city": "Hubballi"}},
    # same hospital mapped again as a building way -> must be de-duplicated
    {"type": "way", "id": 2, "center": {"lat": 15.36502, "lon": 75.12501}, "tags": {"name": "KIMS Hospital"}},
    {"type": "node", "id": 3, "lat": 15.4585, "lon": 75.0080, "tags": {"name": "Dharwad Clinic Hospital"}},
    {"type": "node", "id": 4, "lat": 15.5500, "lon": 75.3000, "tags": {}},   # unnamed, far off the route
    {"type": "node", "id": 5, "tags": {"name": "No coordinates"}},            # must be skipped
]


def fake_post(url, **kwargs):
    r = MagicMock()
    r.json.return_value = {"elements": ELEMENTS}
    r.raise_for_status.return_value = None
    fake_post.last = kwargs["data"]["data"]
    return r


def fake_table(url, **kwargs):
    n = url.count(";")  # targets = number of ';'
    r = MagicMock()
    r.raise_for_status.return_value = None
    r.json.return_value = {
        "code": "Ok",
        "distances": [[0] + [1000 * (i + 1) for i in range(n)]],
        "durations": [[0] + [120 * (i + 1) for i in range(n)]],
    }
    return r


class GeometryTests(unittest.TestCase):
    def test_haversine_known_distance(self):
        # Hubballi to Dharwad is about 19-20 km as the crow flies
        self.assertAlmostEqual(hs.haversine_km(15.3647, 75.1240, 15.4589, 75.0078), 17.0, delta=3)

    def test_point_on_line_has_zero_offset(self):
        off, along = hs.project_on_polyline(*ROUTE[1], ROUTE)
        self.assertLess(off, 0.05)
        self.assertAlmostEqual(along, hs.haversine_km(*ROUTE[0], *ROUTE[1]), delta=0.1)

    def test_offset_is_perpendicular_distance(self):
        # 0.01 deg of latitude (~1.1 km) north of a west-east line
        line = [(15.0, 75.0), (15.0, 75.2)]
        off, along = hs.project_on_polyline(15.01, 75.1, line)
        self.assertAlmostEqual(off, 1.1, delta=0.05)
        self.assertAlmostEqual(along, hs.haversine_km(15.0, 75.0, 15.0, 75.1), delta=0.1)


class ParseTests(unittest.TestCase):
    def test_parse_dedupes_skips_and_normalises(self):
        parsed = hs._parse_elements(ELEMENTS)
        names = [h["name"] for h in parsed]
        self.assertEqual(names.count("KIMS Hospital"), 1)
        self.assertNotIn("No coordinates", names)
        self.assertIn("Hospital (name not listed)", names)
        kims = next(h for h in parsed if h["name"] == "KIMS Hospital")
        self.assertTrue(kims["emergency"])
        self.assertEqual(kims["ownership"], "Government")
        self.assertEqual(kims["phone"], "+918362370000")
        self.assertEqual(kims["address"], "Vidyanagar, Hubballi")


class FindTests(unittest.TestCase):
    def setUp(self):
        hs._cache.clear()

    @patch("services.hospital_service.requests.get", side_effect=fake_table)
    @patch("services.hospital_service.requests.post", side_effect=fake_post)
    def test_radius_mode_sorted_by_road_distance(self, _post, _get):
        out = hs.find_hospitals(15.3647, 75.1240, radius_km=5, limit=10)
        self.assertEqual(out["mode"], "radius")
        self.assertEqual(out["distance_source"], "road")
        distances = [h["distance_km"] for h in out["hospitals"]]
        self.assertEqual(distances, sorted(distances))
        self.assertIn("around:5000,15.36470,75.12400", fake_post.last)
        self.assertNotIn("off_route_km", out["hospitals"][0])

    @patch("services.hospital_service.requests.get", side_effect=fake_table)
    @patch("services.hospital_service.requests.post", side_effect=fake_post)
    def test_route_mode_orders_by_progress_along_route(self, _post, _get):
        out = hs.find_hospitals(*ROUTE[0], radius_km=2, limit=10, route_points=ROUTE)
        self.assertEqual(out["mode"], "route")
        along = [h["along_route_km"] for h in out["hospitals"]]
        self.assertEqual(along, sorted(along))
        self.assertEqual(out["hospitals"][0]["name"], "KIMS Hospital")  # near the start
        self.assertIn("off_route_km", out["hospitals"][0])
        self.assertIn("15.36470,75.12400,15.40000", fake_post.last)

    @patch("services.hospital_service.requests.get", side_effect=requests.ConnectionError("osrm down"))
    @patch("services.hospital_service.requests.post", side_effect=fake_post)
    def test_falls_back_to_estimates_when_osrm_fails(self, _post, _get):
        out = hs.find_hospitals(15.3647, 75.1240, radius_km=5)
        self.assertEqual(out["distance_source"], "estimated")
        h = out["hospitals"][0]
        self.assertAlmostEqual(h["distance_km"], h["straight_km"] * 1.35, delta=0.02)

    @patch("services.hospital_service.requests.get", side_effect=fake_table)
    @patch("services.hospital_service.requests.post", side_effect=fake_post)
    def test_emergency_only_filter(self, _post, _get):
        out = hs.find_hospitals(15.3647, 75.1240, radius_km=5, emergency_only=True)
        self.assertEqual([h["name"] for h in out["hospitals"]], ["KIMS Hospital"])

    @patch("services.hospital_service.requests.post", side_effect=requests.ConnectionError("down"))
    def test_overpass_failure_raises_runtime_error(self, _post):
        with self.assertRaises(RuntimeError):
            hs.find_hospitals(15.3647, 75.1240)

    @patch("services.hospital_service.requests.get", side_effect=fake_table)
    @patch("services.hospital_service.requests.post", side_effect=fake_post)
    def test_second_identical_call_is_cached(self, post, _get):
        hs.find_hospitals(15.3647, 75.1240)
        hs.find_hospitals(15.3647, 75.1240)
        self.assertEqual(post.call_count, 1)


class EndpointTests(unittest.TestCase):
    def setUp(self):
        hs._cache.clear()
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from routes.hospital_routes import router
        app = FastAPI()
        app.include_router(router)
        self.client = TestClient(app)

    @patch("services.hospital_service.requests.get", side_effect=fake_table)
    @patch("services.hospital_service.requests.post", side_effect=fake_post)
    def test_ok(self, _post, _get):
        r = self.client.post("/route/nearby-hospitals", json={"latitude": 15.36, "longitude": 75.12})
        self.assertEqual(r.status_code, 200)
        self.assertGreaterEqual(r.json()["count"], 1)

    def test_validation(self):
        bad = [
            {"latitude": 95, "longitude": 75},
            {"latitude": 15, "longitude": 75, "radius_km": 500},
            {"latitude": 15, "longitude": 75, "route_points": [[15.0]]},
            {"latitude": 15, "longitude": 75, "route_points": [[15.0, 75.0]] * 101},
        ]
        for body in bad:
            self.assertEqual(self.client.post("/route/nearby-hospitals", json=body).status_code, 422, body)

    @patch("services.hospital_service.requests.post", side_effect=requests.ConnectionError("down"))
    def test_provider_failure_is_502(self, _post):
        r = self.client.post("/route/nearby-hospitals", json={"latitude": 15.36, "longitude": 75.12})
        self.assertEqual(r.status_code, 502)


if __name__ == "__main__":
    unittest.main(verbosity=2)
