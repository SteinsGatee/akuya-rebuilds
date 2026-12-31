// Parametric parts made from vertical prisms. Booleans are computed per open
// z interval. Only the symmetric difference at each interface becomes a cap.
use i_overlay::{
    core::{fill_rule::FillRule, overlay::Overlay, overlay_rule::OverlayRule},
    i_float::int::point::IntPoint,
    i_shape::int::shape::IntShapes,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::f64::consts::{FRAC_PI_2, TAU};

const GRID: f64 = 10_000.0;
type Paths = IntShapes<i32>;
type V = [i32; 3];
pub type Vec3 = [f64; 3];
type Triangle = [V; 3];
type Res<T> = Result<T, String>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Recipe {
    pub features: Vec<Feature>,
}
#[derive(Deserialize, Copy, Clone, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Op {
    Add,
    Cut,
    Intersect,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Feature {
    op: Op,
    z: [f64; 2],
    profile: Profile,
    #[serde(default)]
    rotate: f64,
    #[serde(default = "origin")]
    at: Vec<[f64; 2]>,
}
fn origin() -> Vec<[f64; 2]> {
    vec![[0.0, 0.0]]
}
fn segments() -> usize {
    64
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Profile {
    Box {
        size: [f64; 2],
        #[serde(default)]
        radius: f64,
    },
    Circle {
        radius: f64,
        #[serde(default = "segments")]
        segments: usize,
    },
    Polygon {
        points: Vec<[f64; 2]>,
    },
}

fn grid(x: f64) -> Res<i32> {
    if !x.is_finite() || x.abs() > 50_000.0 {
        return Err("coordinates must fit ±50,000 mm".into());
    }
    Ok((x * GRID).round() as i32)
}

impl Profile {
    fn outline(&self) -> Res<Vec<[f64; 2]>> {
        let mut out = vec![];
        match self {
            Self::Circle {
                radius: r,
                segments: n,
            } => {
                if *r <= 0.0 || !(3..=512).contains(n) {
                    return Err("circle needs radius > 0 and 3..512 segments".into());
                }
                for i in 0..*n {
                    let a = i as f64 * TAU / *n as f64;
                    out.push([r * a.cos(), r * a.sin()]);
                }
            }
            Self::Box { size, radius: r } => {
                let (x, y) = (size[0] / 2.0, size[1] / 2.0);
                if x <= 0.0 || y <= 0.0 || *r < 0.0 || *r > x.min(y) {
                    return Err("invalid rectangle size or corner radius".into());
                }
                if *r == 0.0 {
                    return Ok(vec![[x, y], [-x, y], [-x, -y], [x, -y]]);
                }
                for (i, [cx, cy]) in [
                    [x - r, y - r],
                    [r - x, y - r],
                    [r - x, r - y],
                    [x - r, r - y],
                ]
                .into_iter()
                .enumerate()
                {
                    for j in 0..=12 {
                        let a = FRAC_PI_2 * (i as f64 + j as f64 / 12.);
                        out.push([cx + r * a.cos(), cy + r * a.sin()]);
                    }
                }
            }
            Self::Polygon { points } => {
                if !(3..=2048).contains(&points.len()) {
                    return Err("polygon needs 3..2048 points".into());
                }
                return Ok(points.clone());
            }
        }
        Ok(out)
    }
}

struct Layer {
    op: Op,
    a: i32,
    b: i32,
    paths: Paths,
}

fn overlay(a: &Paths, b: &Paths, rule: OverlayRule) -> Paths {
    Overlay::<i32>::from_subj_and_clip(a, b).overlay(rule, FillRule::EvenOdd)
}

impl Feature {
    fn compile(&self) -> Res<Layer> {
        let a = grid(self.z[0])?;
        let b = grid(self.z[1])?;
        if b <= a {
            return Err("z must increase".into());
        }
        if self.at.is_empty() || self.at.len() > 128 {
            return Err("expected 1..128 placements".into());
        }
        let outline = self.profile.outline()?;
        let (sin, cos) = self.rotate.to_radians().sin_cos();
        let mut paths = Vec::new();
        for [dx, dy] in &self.at {
            let mut contour = vec![];
            for [x, y] in &outline {
                contour.push(IntPoint::new(
                    grid(x * cos - y * sin + dx)?,
                    grid(x * sin + y * cos + dy)?,
                ));
            }
            let simple = overlay(&vec![vec![contour]], &vec![], OverlayRule::Subject);
            if simple.is_empty() {
                return Err("profile has zero area".into());
            }
            paths = overlay(&paths, &simple, OverlayRule::Union)
        }
        Ok(Layer {
            op: self.op,
            a,
            b,
            paths,
        })
    }
}

fn section(layers: &[Layer], z: i32) -> Paths {
    let mut body = Vec::new();
    for layer in layers {
        if z < layer.a || z >= layer.b {
            if layer.op == Op::Intersect {
                body.clear()
            }
            continue;
        }
        let rule = match layer.op {
            Op::Add => OverlayRule::Union,
            Op::Cut => OverlayRule::Difference,
            Op::Intersect => OverlayRule::Intersect,
        };
        body = overlay(&body, &layer.paths, rule)
    }
    body
}

fn cap(paths: &Paths, z: i32, top: bool, faces: &mut Vec<Triangle>) -> Res<()> {
    for polygon in paths {
        let mut vertices = Vec::new();
        let mut coordinates = Vec::new();
        let mut holes = Vec::new();
        for (i, ring) in polygon.iter().enumerate() {
            if i > 0 {
                holes.push(vertices.len())
            }
            for p in ring {
                vertices.push([p.x, p.y, z]);
                coordinates.extend([p.x as f64, p.y as f64]);
            }
        }
        let idx =
            earcutr::earcut(&coordinates, &holes, 2).map_err(|_| "could not triangulate a cap")?;
        for t in idx.chunks_exact(3) {
            let mut f = [vertices[t[0]], vertices[t[1]], vertices[t[2]]];
            let s = cross_i(f[0], f[1], f[2])[2];
            if s == 0 {
                continue;
            }
            if (s > 0) != top {
                f.swap(1, 2)
            }
            faces.push(f)
        }
    }
    Ok(())
}

fn walls(paths: &Paths, z: i32, high: i32, faces: &mut Vec<Triangle>) {
    for ring in paths.iter().flatten() {
        for (a, b) in ring.iter().zip(ring.iter().cycle().skip(1)) {
            let p = [a.x, a.y, z];
            let q = [b.x, b.y, z];
            let r = [b.x, b.y, high];
            let s = [a.x, a.y, high];
            faces.extend([[p, q, r], [p, r, s]]);
        }
    }
}

fn cross_i(a: V, b: V, c: V) -> [i64; 3] {
    let u: [i64; 3] = std::array::from_fn(|i| (b[i] - a[i]) as i64);
    let v: [i64; 3] = std::array::from_fn(|i| (c[i] - a[i]) as i64);
    [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ]
}

fn inside_edge(a: V, b: V, p: V) -> bool {
    p != a
        && p != b
        && (0..3).all(|i| (a[i].min(b[i])..=a[i].max(b[i])).contains(&p[i]))
        && cross_i(a, b, p) == [0; 3]
}

// Caps and adjacent walls may divide a straight line at different points.
// Split every exposed long edge on the existing vertices, keeping winding.
fn conform(raw: Vec<Triangle>) -> Res<Vec<Triangle>> {
    let mut vertices = BTreeSet::new();
    let mut edges = BTreeSet::new();
    for f in &raw {
        for j in 0..3 {
            vertices.insert(f[j]);
            edges.insert((f[j], f[(j + 1) % 3]));
        }
    }
    let mut pending = raw;
    let mut final_faces = vec![];
    'face: while let Some(f) = pending.pop() {
        for j in 0..3 {
            let (a, b, c) = (f[j], f[(j + 1) % 3], f[(j + 2) % 3]);
            if edges.contains(&(b, a)) {
                continue;
            }
            if let Some(&p) = vertices
                .range(a.min(b)..=a.max(b))
                .find(|&&p| inside_edge(a, b, p))
            {
                pending.push([a, p, c]);
                pending.push([p, b, c]);
                continue 'face;
            }
        }
        final_faces.push(f)
    }
    let mut counts = BTreeMap::new();
    for f in &final_faces {
        for j in 0..3 {
            let a = f[j];
            let b = f[(j + 1) % 3];
            let count = counts.entry((a.min(b), a.max(b))).or_insert([0, 0]);
            count[usize::from(a < b)] += 1;
        }
    }
    let bad = counts.values().filter(|c| **c != [1, 1]).count();
    if bad > 0 {
        return Err(format!(
            "{bad} open or non-manifold edges; check for touching corners or coincident cuts"
        ));
    }
    Ok(final_faces)
}

pub fn sub(a: Vec3, b: Vec3) -> Vec3 {
    std::array::from_fn(|i| a[i] - b[i])
}
pub fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
pub fn unit(a: Vec3) -> Vec3 {
    let length = dot(a, a).sqrt();
    a.map(|x| x / length)
}

#[derive(Serialize)]
pub struct Report {
    pub triangles: usize,
    pub vertices: usize,
    pub edge_pairs: usize,
    pub min_mm: Vec3,
    pub max_mm: Vec3,
    pub volume_mm3: f64,
    pub area_mm2: f64,
}
pub struct Part {
    pub points: Vec<Vec3>,
    pub faces: Vec<[usize; 3]>,
    pub report: Report,
}

impl Part {
    pub fn make(recipe: &Recipe) -> Res<Self> {
        if !(1..=128).contains(&recipe.features.len()) {
            return Err("expected 1..128 features".into());
        }
        let mut levels = BTreeSet::new();
        let mut layers = vec![];
        for (i, f) in recipe.features.iter().enumerate() {
            let layer = f.compile().map_err(|e| format!("feature {}: {e}", i + 1))?;
            levels.extend([layer.a, layer.b]);
            layers.push(layer);
        }
        let z: Vec<_> = levels.into_iter().collect();
        let mut below = Vec::new();
        let mut raw = vec![];
        for (i, &level) in z.iter().enumerate() {
            let above = section(&layers, level);
            cap(
                &overlay(&below, &above, OverlayRule::Difference),
                level,
                true,
                &mut raw,
            )?;
            cap(
                &overlay(&above, &below, OverlayRule::Difference),
                level,
                false,
                &mut raw,
            )?;
            if let Some(&high) = z.get(i + 1) {
                walls(&above, level, high, &mut raw)
            }
            below = above;
        }
        if raw.is_empty() {
            return Err("the result is empty".into());
        }
        let mut ids = BTreeMap::new();
        let mut points = vec![];
        let mut faces = vec![];
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        let mut area = 0.0;
        let mut volume = 0.0;
        for face in conform(raw)? {
            let tri = face.map(|p| {
                *ids.entry(p).or_insert_with(|| {
                    let v = p.map(|x| x as f64 / GRID);
                    for j in 0..3 {
                        lo[j] = lo[j].min(v[j]);
                        hi[j] = hi[j].max(v[j]);
                    }
                    points.push(v);
                    points.len() - 1
                })
            });
            faces.push(tri);
            let [a, b, c] = tri.map(|id| points[id]);
            let normal = cross(sub(b, a), sub(c, a));
            area += dot(normal, normal).sqrt() / 2.;
            volume += dot(a, normal) / 6.;
        }
        if volume <= 0.0 {
            return Err("volume must be positive".into());
        }
        let report = Report {
            triangles: faces.len(),
            vertices: points.len(),
            edge_pairs: faces.len() * 3 / 2,
            min_mm: lo,
            max_mm: hi,
            volume_mm3: volume,
            area_mm2: area,
        };
        Ok(Self {
            points,
            faces,
            report,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn build(features: Value) -> Res<Report> {
        let recipe: Recipe =
            serde_json::from_value(json!({"features":features})).map_err(|e| e.to_string())?;
        Ok(Part::make(&recipe)?.report)
    }
    fn block() -> Value {
        json!({"op":"add","profile":{"kind":"box","size":[12,10]},"z":[0,4]})
    }
    fn near(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-6, "{a} vs {b}")
    }

    #[test]
    fn reference_box() {
        let m = build(json!([block()])).unwrap();
        near(m.volume_mm3, 480.);
        near(m.area_mm2, 416.);
        assert_eq!(m.triangles, 12);
        assert_eq!(m.vertices, 8);
        assert_eq!(m.max_mm, [6., 5., 4.]);
    }

    #[test]
    fn adjacent_coplanar_and_partial_edges() {
        let raised = json!({"op":"add","profile":{"kind":"box","size":[4,10]},"z":[2,8]});
        let m = build(json!([block(), raised])).unwrap();
        near(m.volume_mm3, 640.);
        let joint =
            json!({"op":"add","profile":{"kind":"box","size":[4,8]},"z":[0,4],"at":[[8,0]]});
        let m = build(json!([block(), joint])).unwrap();
        near(m.volume_mm3, 608.);
    }

    #[test]
    fn through_hole_blind_pocket_and_intersection() {
        let hole =
            json!({"op":"cut","profile":{"kind":"circle","segments":4,"radius":2},"z":[-1,5]});
        let mut pocket =
            json!({"op":"cut","profile":{"kind":"box","size":[2,2]},"z":[2,6],"at":[[4,0]]});
        let m = build(json!([block(), hole, pocket])).unwrap();
        near(m.volume_mm3, 440.);
        pocket["op"] = json!("intersect");
        near(build(json!([block(), pocket])).unwrap().volume_mm3, 8.);
    }

    #[test]
    fn repeated_shapes_use_union_not_xor() {
        let cutter =
            json!({"op":"cut","profile":{"kind":"box","size":[4,2]},"z":[0,4],"at":[[-1,0],[1,0]]});
        near(build(json!([block(), cutter])).unwrap().volume_mm3, 432.);
    }

    #[test]
    fn invalid_recipes_are_rejected() {
        let invalid = json!({"op":"add","profile":{"kind":"box","size":[-2,2]},"z":[0,2]});
        assert!(build(json!([invalid])).is_err());
        let mut cut = block();
        cut["op"] = json!("cut");
        assert!(build(json!([block(), cut])).is_err());
        let mut corner = block();
        corner["at"] = json!([[12, 10]]);
        assert!(build(json!([block(), corner])).is_err());
    }

    #[test]
    fn detailed_example() {
        let recipe: Recipe = serde_json::from_str(include_str!("../examples/hub.json")).unwrap();
        let m = Part::make(&recipe).unwrap().report;
        assert_eq!(m.min_mm, [-38., -26., 0.]);
        assert_eq!(m.max_mm, [38., 26., 17.]);
        let pi = std::f64::consts::PI;
        let ideal = (76. * 52. - (4. - pi) * 49.) * 5.
            + pi * (441. * 4. + 196. * 8. - 64. * 17. - 4. * (6.25 * 3. + 20.25 * 2.));
        assert!((m.volume_mm3 - ideal).abs() / ideal < 0.001);
    }
}
