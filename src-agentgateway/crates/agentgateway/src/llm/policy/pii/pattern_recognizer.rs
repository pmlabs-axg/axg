use regex::Regex;

use super::recognizer::Recognizer;
use super::recognizer_result::RecognizerResult;

#[derive(Debug)]
pub struct Pattern {
	#[allow(dead_code)]
	pub name: String,
	pub regex: Regex,
	pub score: f32,
	pub capture_group: usize,
}

pub struct PatternRecognizer {
	patterns: Vec<Pattern>,
	#[allow(dead_code)]
	context: Vec<String>,
	entity_type: String,
	// validator: Option<&'a dyn PatternValidator>,
}

impl PatternRecognizer {
	pub fn new(entity_type: &str, context: Vec<String>) -> Self {
		Self {
			patterns: Vec::new(),
			context,
			entity_type: entity_type.to_string(),
			// validator: None,
		}
	}
	// pub fn with_validator(mut self, validator: &'a dyn PatternValidator) -> Self {
	//     self.validator = Some(validator);
	//     self
	// }

	pub fn add_pattern(&mut self, name: &str, regex: &str, score: f32) {
		self.add_pattern_with_capture(name, regex, score, 0);
	}

	pub fn add_pattern_with_capture(
		&mut self,
		name: &str,
		regex: &str,
		score: f32,
		capture_group: usize,
	) {
		let pattern = Pattern {
			name: name.to_string(),
			regex: Regex::new(regex).unwrap(),
			score,
			capture_group,
		};
		self.patterns.push(pattern);
	}
}

impl Recognizer for PatternRecognizer {
	fn recognize(&self, text: &str) -> Vec<RecognizerResult> {
		let mut results = Vec::new();
		for pattern in &self.patterns {
			for cap in pattern.regex.captures_iter(text) {
				if let Some(matched) = cap.get(pattern.capture_group) {
					results.push(RecognizerResult {
						entity_type: self.entity_type.clone(),
						matched: matched.as_str().to_string(),
						start: matched.start(),
						end: matched.end(),
						score: pattern.score,
					});
				}
			}
		}
		results
	}
	fn name(&self) -> &str {
		&self.entity_type
	}
}

// Tests are now in the parent module's tests.rs file
