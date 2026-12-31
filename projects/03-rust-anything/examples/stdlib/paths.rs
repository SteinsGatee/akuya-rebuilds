// Handwritten slash-path operations. Rust std::path uses platform-specific path semantics,
// so the parser below treats only '/' as a separator and never touches the filesystem.
use crate::{decode, json, Outcome, Value};

fn clean(path: &str) -> String {
    let anchored = path.starts_with('/');
    let mut out = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => (),
            ".." if out.last().is_some_and(|prior| *prior != "..") => {
                out.pop();
            }
            ".." if anchored => (),
            _ => out.push(part),
        }
    }
    let result = out.join("/");
    if anchored {
        format!("/{result}")
    } else if result.is_empty() {
        ".".to_owned()
    } else {
        result
    }
}

fn split(path: &str) -> (&str, &str) {
    path.split_at(path.rfind('/').map_or(0, |n| n + 1))
}

enum Atom {
    Literal(char),
    One,
    Many,
    Class(bool, Vec<(char, char)>),
}

fn member(input: &mut std::iter::Peekable<std::str::Chars<'_>>) -> Option<char> {
    match input.next()? {
        '\\' => input.next(),
        '-' | ']' => None,
        c => Some(c),
    }
}

fn parse(pattern: &str) -> Option<Vec<Atom>> {
    let mut input = pattern.chars().peekable();
    let mut tokens = Vec::new();
    while let Some(next) = input.next() {
        let item = match next {
            '*' => Atom::Many,
            '?' => Atom::One,
            '\\' => Atom::Literal(input.next()?),
            '[' => {
                let invert = input.next_if_eq(&'^').is_some();
                let mut ranges = Vec::new();
                loop {
                    let start = member(&mut input)?;
                    let end = if input.next_if_eq(&'-').is_some() {
                        member(&mut input)?
                    } else {
                        start
                    };
                    ranges.push((start, end));
                    if input.next_if_eq(&']').is_some() {
                        break;
                    }
                }
                Atom::Class(invert, ranges)
            }
            c => Atom::Literal(c),
        };
        tokens.push(item);
    }
    Some(tokens)
}

// Prefix reachability avoids exponential backtracking through repeated stars.
fn matches(tokens: &[Atom], value: &str) -> bool {
    // The Go matcher can advance a star a single UTF-8 byte at a time.
    // Later single-character tests decode any continuation byte as an invalid
    // one-byte rune. Track byte offsets so those positions are representable.
    let data = value.as_bytes();
    let mut current = vec![false; data.len() + 1];
    current[0] = true;
    for token in tokens {
        if matches!(token, Atom::Many) {
            for i in 0..data.len() {
                if current[i] && data[i] != b'/' {
                    current[i + 1] = true;
                }
            }
            continue;
        }
        let mut next = vec![false; current.len()];
        for i in 0..data.len() {
            if !current[i] {
                continue;
            }
            if let Atom::Literal(c) = token {
                let mut encoded = [0; 4];
                let text = c.encode_utf8(&mut encoded);
                if data[i..].starts_with(text.as_bytes()) {
                    next[i + text.len()] = true;
                }
                continue;
            }
            let (ch, size) = match value.get(i..).and_then(|s| s.chars().next()) {
                Some(c) => (c, c.len_utf8()),
                None => (char::REPLACEMENT_CHARACTER, 1),
            };
            let accepted = match token {
                Atom::One => ch != '/',
                Atom::Class(invert, ranges) => {
                    *invert != ranges.iter().any(|(a, b)| *a <= ch && ch <= *b)
                }
                _ => unreachable!(),
            };
            if accepted {
                next[i + size] = true;
            }
        }
        current = next;
    }
    current[data.len()]
}

pub fn call(name: &str, args: &[Value]) -> Outcome<Value> {
    let parts: Vec<String> = decode(&Value::Array(args.to_vec()))?;
    let a: Vec<&str> = parts.iter().map(String::as_str).collect();
    match (name, a.as_slice()) {
        ("Clean", [s]) => Ok(json!(clean(s))),
        ("IsAbs", [s]) => Ok(json!(s.starts_with('/'))),
        ("Dir", [s]) => Ok(json!(clean(split(s).0))),
        ("Split", [s]) => Ok(json!(split(s))),
        ("Ext", [s]) => {
            let tail = split(s).1;
            Ok(json!(tail.rfind('.').map_or("", |i| &tail[i..])))
        }
        ("Base", [s]) => {
            let visible = s.trim_end_matches('/');
            Ok(json!(if s.is_empty() {
                "."
            } else if visible.is_empty() {
                "/"
            } else {
                split(visible).1
            }))
        }
        ("Join", values) => {
            let nonempty: Vec<_> = values.iter().copied().filter(|s| !s.is_empty()).collect();
            Ok(json!(if nonempty.is_empty() {
                String::new()
            } else {
                clean(&nonempty.join("/"))
            }))
        }
        ("Match", [pattern, path]) => Ok(match parse(pattern) {
            None => json!({"matched":false,"error":"syntax error in pattern"}),
            Some(atoms) => json!({"matched":matches(&atoms,path),"error":""}),
        }),
        _ => Err((
            "ValueError",
            "unknown operation or wrong argument count".into(),
        )),
    }
}
