// Handwritten f64 colour transforms, expressed as a chroma triangle and a linear YIQ matrix.
// No Python calls, recorded samples or expected results are present in the library.
use crate::{decode, json, Outcome, Value};

type Color = [f64; 3];

fn polar([red, green, blue]: Color, lightness: bool) -> Color {
    let high = red.max(green).max(blue);
    let low = red.min(green).min(blue);
    let span = high - low;
    let center = (high + low) * 0.5;
    let mut hue = 0.0;
    if span > 0.0 {
        let sector = if red == high {
            (green - blue) / span
        } else if green == high {
            2.0 + (blue - red) / span
        } else {
            4.0 + (red - green) / span
        };
        hue = (sector / 6.0).rem_euclid(1.0)
    }
    if lightness {
        let diameter = if center <= 0.5 {
            high + low
        } else {
            (1.0 - high) + (1.0 - low)
        };
        [hue, center, if span == 0.0 { 0.0 } else { span / diameter }]
    } else {
        [hue, if high == 0.0 { 0.0 } else { span / high }, high]
    }
}

// A single periodic triangle, offset by 120 degrees for each colour channel.
fn components(h: f64, dark: f64, chroma: f64) -> Color {
    [0.0, 4.0, 2.0].map(|shift| {
        let wave = ((6.0 * h + shift).rem_euclid(6.0) - 3.0).abs() - 1.0;
        dark + chroma * wave.clamp(0.0, 1.0)
    })
}

fn convert(name: &str, input: Color) -> Outcome<Color> {
    let [a, b, c] = input;
    let output = match name {
        "rgb_to_hls" => polar(input, true),
        "rgb_to_hsv" => polar(input, false),
        "hls_to_rgb" => {
            let chroma = 2.0 * b.min(1.0 - b) * c;
            components(a, b - chroma * 0.5, chroma)
        }
        "hsv_to_rgb" => components(a, c * (1.0 - b), c * b),
        "rgb_to_yiq" => [
            0.30 * a + 0.59 * b + 0.11 * c,
            0.599 * a - 0.2773 * b - 0.3217 * c,
            0.213 * a - 0.5251 * b + 0.3121 * c,
        ],
        "yiq_to_rgb" => {
            // Invert the 2x2 chroma basis, then recover green from luminance.
            let det = 0.74 * 0.41 + 0.27 * 0.48;
            let dr = (0.41 * b + 0.27 * c) / det;
            let db = (0.74 * c - 0.48 * b) / det;
            [a + dr, a - (0.30 * dr + 0.11 * db) / 0.59, a + db].map(|x| x.clamp(0.0, 1.0))
        }
        _ => return Err(("ValueError", "unknown colour transform".into())),
    };
    Ok(output)
}

pub fn call(name: &str, args: &[Value]) -> Outcome<Value> {
    let triple: Color = decode(&Value::Array(args.to_vec()))?;
    Ok(json!(convert(name, triple)?))
}
