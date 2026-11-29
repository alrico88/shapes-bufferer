import type {
  Feature,
  FeatureCollection,
  Geometry,
  GeometryCollection,
  MultiPolygon,
  Point,
  Polygon,
} from "geojson";
import { type BBox, BBoxToGeoJSONFeature, getGeohashBBox } from "bbox-helper-functions";
import { describe, expect, test } from "vite-plus/test";
import { area } from "@turf/area";
import { booleanContains } from "@turf/boolean-contains";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import {
  bufferBBox,
  bufferFeature,
  bufferGeoJSON,
  bufferGeoJSONRings,
  bufferGeohash,
  type BufferMapItem,
} from "../src";

const originalBBox = [-3.707651, 40.423234, -3.679004, 40.437593] as BBox;
const originalBBoxAsFeature = BBoxToGeoJSONFeature(originalBBox);

describe("Feature Bufferer test", () => {
  test("Buffered Feature should contain the original shape", () => {
    const buffered = bufferFeature(originalBBoxAsFeature, 1);

    expect(booleanContains(buffered, originalBBoxAsFeature)).toBe(true);
  });

  test("Buffering a Point should produce a roughly circular Polygon", () => {
    const point: Feature<Point> = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [-3.7, 40.42] },
      properties: {},
    };

    const buffered = bufferFeature(point, 1);

    expect(buffered.geometry?.type).toBe("Polygon");
    // A 1 km radius circle is ~3.14 km2; polygonal approximation is slightly smaller
    expect(area(buffered) / 1e6).toBeGreaterThan(3.1);
    expect(area(buffered) / 1e6).toBeLessThan(3.15);
  });

  test("Bigger distances should produce bigger shapes", () => {
    const small = bufferFeature(originalBBoxAsFeature, 1);
    const big = bufferFeature(originalBBoxAsFeature, 2);

    expect(area(big)).toBeGreaterThan(area(small));
    expect(booleanContains(big, small)).toBe(true);
  });
});

describe("BBox Bufferer test", () => {
  test("Buffered BBox should contain the original BBox", () => {
    const buffered = bufferBBox(originalBBox, 1);
    const bufferedAsFeature = BBoxToGeoJSONFeature(buffered);

    expect(booleanContains(bufferedAsFeature, originalBBoxAsFeature)).toBe(true);
  });
});

describe("Geohash Bufferer test", () => {
  const geohash = "ezjmu5";
  const geohashAsFeature = BBoxToGeoJSONFeature(getGeohashBBox(geohash));

  test("Buffered BBox should contain the original geohash BBox", () => {
    const mapping: BufferMapItem[] = [
      {
        precision: geohash.length,
        bufferInKm: 1,
      },
    ];

    const buffered = bufferGeohash(geohash, mapping);
    const bufferedAsFeature = BBoxToGeoJSONFeature(buffered);

    expect(booleanContains(bufferedAsFeature, geohashAsFeature)).toBe(true);
  });

  test("Should use the mapping entry matching the geohash precision", () => {
    const mapping: BufferMapItem[] = [
      { precision: 5, bufferInKm: 10 },
      { precision: 6, bufferInKm: 1 },
    ];

    expect(bufferGeohash(geohash, mapping)).toEqual(bufferBBox(getGeohashBBox(geohash), 1));
  });

  test("An error should be thrown if no mapping is found for the precision", () => {
    const mapping: BufferMapItem[] = [];

    const func = () => bufferGeohash(geohash, mapping);

    expect(func).toThrowError("Buffer distance not found for precision 6");
  });
});

describe("GeoJSON Bufferer test", () => {
  const secondaryBBox = [-3.607651, 40.423234, -3.579004, 40.437593] as BBox;
  const secondaryBBoxAsFeature = BBoxToGeoJSONFeature(secondaryBBox);

  test("Buffered GeoJSON should return one feature per distance in input order", () => {
    const buffered = bufferGeoJSON(originalBBoxAsFeature.geometry, [2, 1]);

    expect(buffered.type).toBe("FeatureCollection");
    expect(buffered.features).toHaveLength(2);
    expect(buffered.features[0].properties).toEqual({
      distance: 2,
      units: "kilometers",
      type: "buffer",
      empty: false,
    });
    expect(buffered.features[1].properties).toEqual({
      distance: 1,
      units: "kilometers",
      type: "buffer",
      empty: false,
    });
    expect(buffered.features[0].geometry?.type).toMatch(/Polygon/);
    expect(buffered.features[1].geometry?.type).toMatch(/Polygon/);
  });

  test("Buffered GeoJSON should union the whole input into a single feature per distance", () => {
    const featureCollection: FeatureCollection = {
      type: "FeatureCollection",
      features: [originalBBoxAsFeature, secondaryBBoxAsFeature],
    };

    const buffered = bufferGeoJSON(featureCollection, [1]);

    expect(buffered.features).toHaveLength(1);
    expect(buffered.features[0].geometry?.type).toBe("MultiPolygon");
  });

  test("Buffered GeoJSON should flatten GeometryCollections and ignore null geometries", () => {
    const geometryCollection: GeometryCollection = {
      type: "GeometryCollection",
      geometries: [
        originalBBoxAsFeature.geometry,
        {
          type: "GeometryCollection",
          geometries: [secondaryBBoxAsFeature.geometry],
        },
      ],
    };
    const featureCollection: FeatureCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: null as unknown as Geometry,
          properties: {
            shouldNotBeCopied: true,
          },
        },
        {
          type: "Feature",
          geometry: geometryCollection,
          properties: {
            shouldNotBeCopied: true,
          },
        },
      ],
    };

    const buffered = bufferGeoJSON(featureCollection, [1]);

    expect(buffered.features).toHaveLength(1);
    expect(buffered.features[0].geometry?.type).toBe("MultiPolygon");
    expect(buffered.features[0].properties).toEqual({
      distance: 1,
      units: "kilometers",
      type: "buffer",
      empty: false,
    });
  });

  test("Buffered GeoJSON should merge overlapping shapes into a single Polygon", () => {
    const overlapping = BBoxToGeoJSONFeature([-3.69, 40.43, -3.67, 40.44]);
    const featureCollection: FeatureCollection = {
      type: "FeatureCollection",
      features: [originalBBoxAsFeature, overlapping],
    };

    const [merged] = bufferGeoJSON(featureCollection, [1]).features;

    expect(merged.geometry?.type).toBe("Polygon");
    expect(booleanContains(merged, originalBBoxAsFeature)).toBe(true);
    expect(booleanContains(merged, overlapping)).toBe(true);
  });

  test("Buffered GeoJSON should throw when the input has no geometries", () => {
    const empty: FeatureCollection = { type: "FeatureCollection", features: [] };

    expect(() => bufferGeoJSON(empty, [1])).toThrowError(
      "GeoJSON must contain at least one geometry",
    );
    expect(() =>
      bufferGeoJSON(
        { type: "Feature", geometry: null as unknown as Geometry, properties: {} },
        [1],
      ),
    ).toThrowError("GeoJSON must contain at least one geometry");
  });

  test("Buffered GeoJSON should validate distances", () => {
    expect(() => bufferGeoJSON(originalBBoxAsFeature, [0])).toThrowError();
    expect(() => bufferGeoJSON(originalBBoxAsFeature, [-1])).toThrowError();
  });
});

describe("GeoJSON Ring Bufferer test", () => {
  test("Buffered GeoJSON rings should return one feature per range in input order", () => {
    const rings = bufferGeoJSONRings(originalBBoxAsFeature, [
      { from: 1, to: 2 },
      { from: 0, to: 1 },
    ]);

    expect(rings.type).toBe("FeatureCollection");
    expect(rings.features).toHaveLength(2);
    expect(rings.features[0].properties).toEqual({
      from: 1,
      to: 2,
      units: "kilometers",
      type: "ring",
      empty: false,
    });
    expect(rings.features[1].properties).toEqual({
      from: 0,
      to: 1,
      units: "kilometers",
      type: "ring",
      empty: false,
    });
    expect(rings.features[0].geometry?.type).toMatch(/Polygon/);
    expect(rings.features[1].geometry?.type).toMatch(/Polygon/);
  });

  test("A ring starting at 0 should equal the plain buffer", () => {
    const [ring] = bufferGeoJSONRings(originalBBoxAsFeature, [{ from: 0, to: 1 }]).features;
    const [plain] = bufferGeoJSON(originalBBoxAsFeature, [1]).features;

    expect(ring.geometry).toEqual(plain.geometry);
  });

  test("A ring should exclude the inner buffer and keep the band between distances", () => {
    const [ring] = bufferGeoJSONRings(originalBBoxAsFeature, [{ from: 1, to: 2 }]).features;
    const [inner, outer] = bufferGeoJSON(originalBBoxAsFeature, [1, 2]).features;
    const center: [number, number] = [-3.6933275, 40.4304135];

    expect(ring.geometry?.type).toBe("Polygon");
    // The ring has a hole where the inner buffer is
    expect((ring.geometry as Polygon).coordinates).toHaveLength(2);
    expect(booleanPointInPolygon(center, ring as Feature<Polygon>)).toBe(false);
    expect(area(ring)).toBeCloseTo(area(outer) - area(inner), -3);
  });

  test("Rings of multiple separate shapes should be MultiPolygons with holes", () => {
    const featureCollection: FeatureCollection = {
      type: "FeatureCollection",
      features: [
        originalBBoxAsFeature,
        BBoxToGeoJSONFeature([-3.407651, 40.423234, -3.379004, 40.437593]),
      ],
    };

    const [ring] = bufferGeoJSONRings(featureCollection, [{ from: 1, to: 2 }]).features;

    expect(ring.geometry?.type).toBe("MultiPolygon");
    expect((ring.geometry as MultiPolygon).coordinates).toHaveLength(2);
    (ring.geometry as MultiPolygon).coordinates.forEach((polygon) => {
      expect(polygon).toHaveLength(2);
    });
  });

  test("Buffered GeoJSON rings should validate ranges", () => {
    expect(() => bufferGeoJSONRings(originalBBoxAsFeature, [{ from: -1, to: 1 }])).toThrowError();
    expect(() => bufferGeoJSONRings(originalBBoxAsFeature, [{ from: 1, to: 1 }])).toThrowError();
    expect(() => bufferGeoJSONRings(originalBBoxAsFeature, [{ from: 2, to: 1 }])).toThrowError();
  });
});
