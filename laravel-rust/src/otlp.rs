//! OTLP's `ExportLogsServiceRequest` in protobuf, the encoding Django's exporter
//! (`opentelemetry-exporter-otlp-proto-http`) posts to `PostHog` Logs. Only what a log record
//! carries here is written: scalar attributes, a string body, the time, the severity; a zero or
//! empty field is left out, as protobuf leaves out a default.
//!
//! Field numbers are `opentelemetry/proto/{collector/logs,logs,resource,common}/v1/*.proto`.

/// An attribute's value: Django's exporter keeps `str | int | float | bool` and drops the rest.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Scalar {
    Text(String),
    Int(i64),
    Float(f64),
    Bool(bool),
}

/// One log record, as `LoggerProvider.get_logger(scope).emit(...)` makes it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Record {
    pub(crate) scope: String,
    pub(crate) time_unix_nano: u64,
    pub(crate) observed_time_unix_nano: u64,
    pub(crate) severity_number: u64,
    pub(crate) severity_text: &'static str,
    pub(crate) body: String,
    pub(crate) attributes: Vec<(String, Scalar)>,
}

const VARINT: u64 = 0;
const FIXED64: u64 = 1;
const LENGTH: u64 = 2;

fn varint(out: &mut Vec<u8>, mut value: u64) {
    while value >= 0x80 {
        out.push(u8::try_from(value & 0x7f).unwrap_or(0) | 0x80);
        value >>= 7;
    }
    out.push(u8::try_from(value).unwrap_or(0));
}

fn tag(out: &mut Vec<u8>, field: u64, wire: u64) {
    varint(out, (field << 3) | wire);
}

fn bytes(out: &mut Vec<u8>, field: u64, value: &[u8]) {
    tag(out, field, LENGTH);
    varint(out, u64::try_from(value.len()).unwrap_or(u64::MAX));
    out.extend_from_slice(value);
}

fn text(out: &mut Vec<u8>, field: u64, value: &str) {
    if !value.is_empty() {
        bytes(out, field, value.as_bytes());
    }
}

fn fixed64(out: &mut Vec<u8>, field: u64, value: u64) {
    if value != 0 {
        tag(out, field, FIXED64);
        out.extend_from_slice(&value.to_le_bytes());
    }
}

fn any_value(value: &Scalar) -> Vec<u8> {
    let mut out = Vec::new();
    match value {
        Scalar::Text(text) => bytes(&mut out, 1, text.as_bytes()),
        Scalar::Bool(flag) => {
            tag(&mut out, 2, VARINT);
            varint(&mut out, u64::from(*flag));
        }
        Scalar::Int(number) => {
            tag(&mut out, 3, VARINT);
            varint(&mut out, u64::from_ne_bytes(number.to_ne_bytes()));
        }
        Scalar::Float(number) => {
            tag(&mut out, 4, FIXED64);
            out.extend_from_slice(&number.to_bits().to_le_bytes());
        }
    }
    out
}

fn key_value(key: &str, value: &Scalar) -> Vec<u8> {
    let mut out = Vec::new();
    bytes(&mut out, 1, key.as_bytes());
    bytes(&mut out, 2, &any_value(value));
    out
}

fn log_record(record: &Record) -> Vec<u8> {
    let mut out = Vec::new();
    fixed64(&mut out, 1, record.time_unix_nano);
    if record.severity_number != 0 {
        tag(&mut out, 2, VARINT);
        varint(&mut out, record.severity_number);
    }
    text(&mut out, 3, record.severity_text);
    bytes(&mut out, 5, &any_value(&Scalar::Text(record.body.clone())));
    for (key, value) in &record.attributes {
        bytes(&mut out, 6, &key_value(key, value));
    }
    fixed64(&mut out, 11, record.observed_time_unix_nano);
    out
}

/// The request body for `records`, under one resource, one scope per run of records that share
/// one, in the order they came.
pub(crate) fn export_request(resource: &[(&str, Scalar)], records: &[Record]) -> Vec<u8> {
    let mut resource_logs = Vec::new();
    let mut attributes = Vec::new();
    for (key, value) in resource {
        bytes(&mut attributes, 1, &key_value(key, value));
    }
    bytes(&mut resource_logs, 1, &attributes);
    let mut scopes: Vec<(&str, Vec<u8>)> = Vec::new();
    for record in records {
        let encoded = log_record(record);
        if let Some((_, logs)) = scopes.iter_mut().find(|(scope, _)| *scope == record.scope) {
            bytes(logs, 2, &encoded);
        } else {
            let mut logs = Vec::new();
            let mut scope = Vec::new();
            text(&mut scope, 1, &record.scope);
            bytes(&mut logs, 1, &scope);
            bytes(&mut logs, 2, &encoded);
            scopes.push((&record.scope, logs));
        }
    }
    for (_, logs) in scopes {
        bytes(&mut resource_logs, 2, &logs);
    }
    let mut out = Vec::new();
    bytes(&mut out, 1, &resource_logs);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_varint_is_seven_bits_a_byte_low_first() {
        let mut out = Vec::new();
        varint(&mut out, 300);
        assert_eq!(out, [0xac, 0x02]);
    }

    #[test]
    fn a_negative_int_is_ten_bytes_as_protobuf_writes_int64() {
        let encoded = any_value(&Scalar::Int(-1));
        assert_eq!(encoded.len(), 11);
    }

    #[test]
    fn records_of_one_scope_share_its_scope_logs() {
        let record = |scope: &str| Record {
            scope: scope.to_owned(),
            time_unix_nano: 1,
            observed_time_unix_nano: 1,
            severity_number: 9,
            severity_text: "INFO",
            body: String::new(),
            attributes: Vec::new(),
        };
        let one = export_request(&[], &[record("a"), record("a")]);
        let two = export_request(&[], &[record("a"), record("b")]);
        assert!(two.len() > one.len(), "a second scope adds its header");
    }
}
