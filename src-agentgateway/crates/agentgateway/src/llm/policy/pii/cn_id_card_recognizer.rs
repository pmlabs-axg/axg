use crate::llm::policy::pii::pattern_recognizer::PatternRecognizer;
use crate::llm::policy::pii::recognizer::Recognizer;

pub struct CnIdCardRecognizer {
	recognizer: PatternRecognizer,
}

impl CnIdCardRecognizer {
	pub fn new() -> Self {
		let mut recognizer = PatternRecognizer::new(
			"CN_ID_CARD",
			vec![
				"身份证".to_string(),
				"身份证号".to_string(),
				"身份证号码".to_string(),
			],
		);

		// 18-digit ID card: RRRRRRYYYYMMDDSSSC
		// R = region code (6 digits), Y = year, M = month, D = day, S = sequence, C = checksum (0-9 or X)
		// Supports optional spaces between groups
		// Uses (^|[^0-9]) as boundary since Rust regex crate doesn't support lookbehind
		recognizer.add_pattern_with_capture(
			"CN_ID_CARD_18_FORMATTED",
			r"(?:^|[^0-9])([1-9]\d{5}\s?\d{4}\s?(?:0[1-9]|1[0-2])\s?(?:0[1-9]|[12]\d|3[01])\s?\d{3}[\dXx])([^0-9]|$)",
			0.7,
			1,
		);

		// 15-digit old format ID card (pre-1999)
		recognizer.add_pattern_with_capture(
			"CN_ID_CARD_15",
			r"(?:^|[^0-9])([1-9]\d{5}\s?\d{2}\s?(?:0[1-9]|1[0-2])\s?(?:0[1-9]|[12]\d|3[01])\s?\d{3})([^0-9]|$)",
			0.4,
			1,
		);

		Self { recognizer }
	}
}

impl Recognizer for CnIdCardRecognizer {
	fn recognize(&self, text: &str) -> Vec<super::recognizer_result::RecognizerResult> {
		self.recognizer.recognize(text)
	}
	fn name(&self) -> &str {
		self.recognizer.name()
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn test_valid_cn_id_card() {
		let recognizer = CnIdCardRecognizer::new();
		let text = "My ID is 110101199001010015.";
		let results = recognizer.recognize(text);
		assert_eq!(results.len(), 1);
		assert_eq!(results[0].matched, "110101199001010015");
		assert_eq!(results[0].entity_type, "CN_ID_CARD");
	}

	#[test]
	fn test_valid_cn_id_card_with_x() {
		let recognizer = CnIdCardRecognizer::new();
		let text = "My ID is 11010119900101004x.";
		let results = recognizer.recognize(text);
		assert_eq!(results.len(), 1);
		assert_eq!(results[0].matched, "11010119900101004x");
	}

	#[test]
	fn test_wrong_checksum_still_detected() {
		// No checksum validation is performed; a format-matching ID with a
		// wrong check digit is still detected so it cannot bypass the guardrail.
		let recognizer = CnIdCardRecognizer::new();
		let text = "My ID is 110101199001011099.";
		let results = recognizer.recognize(text);
		assert_eq!(results.len(), 1);
		assert_eq!(results[0].matched, "110101199001011099");
	}

	#[test]
	fn test_multiple_ids() {
		let recognizer = CnIdCardRecognizer::new();
		let text = "IDs: 110101199001010015 and 310101198505152239";
		let results = recognizer.recognize(text);
		assert_eq!(results.len(), 2);
		assert!(results.iter().any(|r| r.matched == "110101199001010015"));
		assert!(results.iter().any(|r| r.matched == "310101198505152239"));
	}

	#[test]
	fn test_15_digit_old_format() {
		let recognizer = CnIdCardRecognizer::new();
		let text = "Old ID: 110101900101001";
		let results = recognizer.recognize(text);
		assert_eq!(results.len(), 1);
		assert_eq!(results[0].matched, "110101900101001");
	}
}
