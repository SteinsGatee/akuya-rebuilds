use crate::solid::{Part, Vec3, cross, dot, sub, unit};
use std::{
    fs,
    io::{self, Write},
    path::Path,
};

impl Part {
    pub fn obj(&self, mut dst: impl Write) -> io::Result<()> {
        writeln!(dst, "# Cutplane | millimetres")?;
        for [x, y, z] in &self.points {
            writeln!(dst, "v {x} {y} {z}")?
        }
        for tri in &self.faces {
            let [i, j, k] = tri.map(|n| n + 1);
            writeln!(dst, "f {i} {j} {k}")?;
        }
        Ok(())
    }

    pub fn stl(&self, mut dst: impl Write) -> io::Result<()> {
        dst.write_all(&[0; 80])?;
        dst.write_all(&(self.faces.len() as u32).to_le_bytes())?;
        for f in &self.faces {
            let [a, b, c] = f.map(|i| self.points[i]);
            let n = unit(cross(sub(b, a), sub(c, a)));
            for p in [n, a, b, c] {
                for v in p {
                    dst.write_all(&(v as f32).to_le_bytes())?
                }
            }
            dst.write_all(&[0, 0])?;
        }
        Ok(())
    }

    // Build everything in memory first so invalid recipes leave no output.
    pub fn export(&self, path: &Path) -> io::Result<Vec<u8>> {
        let mut obj = vec![];
        let mut stl = vec![];
        self.obj(&mut obj)?;
        self.stl(&mut stl)?;
        let image = self.preview()?;
        let report = serde_json::to_vec_pretty(&self.report)?;
        fs::create_dir(path)?;
        fs::write(path.join("part.obj"), obj)?;
        fs::write(path.join("part.stl"), stl)?;
        fs::write(path.join("measurements.json"), report)?;
        fs::write(path.join("preview.png"), &image)?;
        Ok(image)
    }

    pub fn preview(&self) -> io::Result<Vec<u8>> {
        render(&self.points, &self.faces, None, [0.76, -1.15, 1.06])
    }
}

#[derive(serde::Deserialize)]
pub struct RenderInput {
    points: Vec<Vec3>,
    faces: Vec<[usize; 3]>,
    colors: Vec<Vec3>,
    eye: Vec3,
}

impl RenderInput {
    pub fn png(&self) -> io::Result<Vec<u8>> {
        if self.points.len() < 3
            || self.faces.is_empty()
            || self.faces.len() != self.colors.len()
            || self.faces.iter().flatten().any(|&v| v >= self.points.len())
            || dot(self.eye, self.eye) < 1e-14
        {
            return Err(io::Error::other("bad mesh or camera"));
        }
        render(&self.points, &self.faces, Some(&self.colors), self.eye)
    }
}

fn render(
    points: &[Vec3],
    faces: &[[usize; 3]],
    colors: Option<&[Vec3]>,
    eye: Vec3,
) -> io::Result<Vec<u8>> {
    const SS: usize = 2;
    const W: usize = 840 * SS;
    const H: usize = 560 * SS;
    let eye = unit(eye);
    let light = unit([-0.65, -0.38, 1.2]);
    let screen = projection(points, eye, W, H);
    let shadow = projection(points, light, W, H);
    let mut depth = vec![f64::NEG_INFINITY; W * H];
    let mut light_depth = depth.clone();
    let mut pixels = vec![[242u8, 244, 241]; W * H];
    for f in faces {
        raster(f.map(|i| shadow[i]), W, H, |x, y, z, _| {
            let d = &mut light_depth[x + W * y];
            *d = d.max(z)
        });
    }
    for (i, f) in faces.iter().enumerate() {
        let [a, b, c] = f.map(|i| points[i]);
        let normal = unit(cross(sub(b, a), sub(c, a)));
        if dot(normal, eye) <= 0. {
            continue;
        }
        let rim = dot(normal, unit([0.2, 1., 0.8])).max(0.);
        let diffuse = dot(normal, light).max(0.);
        let gloss = dot(
            normal,
            unit([light[0] + eye[0], light[1] + eye[1], light[2] + eye[2]]),
        )
        .max(0.)
        .powi(18);
        let light_coords = f.map(|i| shadow[i]);
        raster(f.map(|i| screen[i]), W, H, |x, y, z, weights| {
            let index = y * W + x;
            if depth[index] >= z {
                return;
            }
            depth[index] = z;
            let [u, v, t]: Vec3 = std::array::from_fn(|k| {
                weights[0] * light_coords[0][k]
                    + weights[1] * light_coords[1][k]
                    + weights[2] * light_coords[2][k]
            });
            let occluded = light_depth[v as usize * W + u as usize] > t + 2.8;
            let shade = if occluded { 0.27 } else { 1.0 };
            let strength = 0.35 + rim * 0.16 + 0.57 * diffuse * shade;
            let metal = gloss * shade * 55. + 12. * (y as f64 / H as f64);
            pixels[index] = colors
                .map_or([89., 154., 189.], |all| all[i])
                .map(|v| (v * strength + metal) as u8);
        });
    }
    let mut rgb = Vec::with_capacity(W * H * 3 / 4);
    for y in (0..H).step_by(SS) {
        for x in (0..W).step_by(SS) {
            let i = y * W + x;
            for k in 0..3 {
                let total: u16 = [i, i + 1, i + W, i + W + 1]
                    .iter()
                    .map(|&j| pixels[j][k] as u16)
                    .sum();
                rgb.push((total / 4) as u8);
            }
        }
    }
    let mut png_data = vec![];
    {
        let mut encoder = png::Encoder::new(&mut png_data, (W / SS) as u32, (H / SS) as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(io::Error::other)?;
        writer.write_image_data(&rgb).map_err(io::Error::other)?;
    }
    Ok(png_data)
}

fn projection(points: &[Vec3], eye: Vec3, w: usize, h: usize) -> Vec<Vec3> {
    let right = if eye[2].abs() > 0.99999 {
        [1., 0., 0.]
    } else {
        unit(cross([0., 0., 1.], eye))
    };
    let down = cross(right, eye);
    let mut screen: Vec<_> = points
        .iter()
        .map(|&p| [dot(p, right), dot(p, down), dot(p, eye)])
        .collect();
    let mut lo = [f64::INFINITY; 2];
    let mut hi = [f64::NEG_INFINITY; 2];
    for p in &screen {
        for k in 0..2 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k])
        }
    }
    let s = 0.84 * (w as f64 / (hi[0] - lo[0])).min(h as f64 / (hi[1] - lo[1]));
    for p in &mut screen {
        p[0] = (p[0] - (lo[0] + hi[0]) / 2.) * s + w as f64 / 2.;
        p[1] = (p[1] - (lo[1] + hi[1]) / 2.) * s + h as f64 / 2.;
        p[2] *= s;
    }
    screen
}

// Pixel centres and barycentric weights are shared by the light pass and
// camera pass. Every triangle participates in the shadow map, including holes.
fn raster([a, b, c]: [Vec3; 3], w: usize, h: usize, mut hit: impl FnMut(usize, usize, f64, Vec3)) {
    let s = sub(b, a);
    let t = sub(c, a);
    let det = s[0] * t[1] - s[1] * t[0];
    if det.abs() < 1e-10 {
        return;
    }
    let range = |k: usize, limit: usize| {
        let lo = a[k].min(b[k]).min(c[k]).floor() as usize;
        let hi = a[k].max(b[k]).max(c[k]).ceil() as usize;
        lo..hi.min(limit)
    };
    for y in range(1, h) {
        for x in range(0, w) {
            let dx = x as f64 + 0.5 - a[0];
            let dy = y as f64 + 0.5 - a[1];
            let v = (dx * t[1] - dy * t[0]) / det;
            let q = (s[0] * dy - s[1] * dx) / det;
            let u = 1. - v - q;
            if u.min(v).min(q) >= -1e-9 {
                hit(x, y, u * a[2] + v * b[2] + q * c[2], [u, v, q])
            }
        }
    }
}
