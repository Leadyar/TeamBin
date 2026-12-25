fn normalize_jira_code_lang(lang: &str) -> String {
    let lower = lang.trim().to_ascii_lowercase();
    match lower.as_str() {
        "js" => "javascript".to_string(),
        "ts" => "javascript".to_string(),
        "py" => "python".to_string(),
        "sh" | "shell" | "zsh" => "bash".to_string(),
        "yml" => "yaml".to_string(),
        "golang" => "go".to_string(),
        other => other.to_string(),
    }
}

pub(super) fn convert_markdown_code_blocks_to_jira(markdown: &str) -> String {
    let mut out = String::with_capacity(markdown.len() + 32);
    let lines = markdown.split('\n');
    let mut in_code = false;
    let mut is_first_line = true;

    for line in lines {
        if !is_first_line {
            out.push('\n');
        }
        is_first_line = false;

        let trimmed_line = line.trim_end_matches('\r');
        let trimmed_start = trimmed_line.trim_start();

        if !in_code {
            if let Some(rest) = trimmed_start.strip_prefix("```") {
                in_code = true;
                let lang = rest.trim();
                let normalized_lang = normalize_jira_code_lang(lang);
                if normalized_lang.is_empty() {
                    out.push_str("{code}");
                } else {
                    out.push_str(&format!("{{code:{}}}", normalized_lang));
                }
            } else {
                out.push_str(trimmed_line);
            }
        } else {
            if trimmed_start.starts_with("```") {
                in_code = false;
                out.push_str("{code}");
            } else {
                out.push_str(trimmed_line);
            }
        }
    }

    if in_code {
        out.push_str("\n{code}");
    }

    out
}

fn convert_jira_code_blocks_to_markdown(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 32);
    let lines = text.split('\n');
    let mut in_code = false;
    let mut is_first_line = true;

    for line in lines {
        if !is_first_line {
            out.push('\n');
        }
        is_first_line = false;

        let trimmed_line = line.trim_end_matches('\r');
        let trimmed = trimmed_line.trim();

        if !in_code {
            if trimmed.starts_with("{code") && trimmed.ends_with('}') {
                in_code = true;
                let inner = &trimmed[5..trimmed.len() - 1]; // e.g. ":sql" or ":language=sql"
                let lang = inner
                    .split('|')
                    .next()
                    .unwrap_or("")
                    .trim_start_matches(':')
                    .trim_start_matches("language=")
                    .trim();
                if lang.is_empty() {
                    out.push_str("```");
                } else {
                    out.push_str(&format!("```{}", lang));
                }
            } else {
                out.push_str(trimmed_line);
            }
        } else {
            if trimmed == "{code}" || trimmed.starts_with("{code}") {
                in_code = false;
                out.push_str("```");
            } else {
                out.push_str(trimmed_line);
            }
        }
    }

    if in_code {
        out.push_str("\n```");
    }

    out
}

pub(super) fn extract_jira_description(value: &Option<serde_json::Value>) -> Option<String> {
    let val = value.as_ref()?;
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        return if trimmed.is_empty() {
            None
        } else {
            Some(convert_jira_code_blocks_to_markdown(trimmed))
        };
    }
    fn extract_text_from_adf(node: &serde_json::Value, out: &mut String) {
        let node_type = node.get("type").and_then(|t| t.as_str()).unwrap_or("");
        if node_type == "codeBlock" {
            let lang = node
                .get("attrs")
                .and_then(|a| a.get("language"))
                .and_then(|l| l.as_str())
                .unwrap_or("");
            out.push_str(&format!("\n```{}\n", lang));
            if let Some(content) = node.get("content").and_then(|c| c.as_array()) {
                for child in content {
                    extract_text_from_adf(child, out);
                }
            }
            out.push_str("\n```\n");
            return;
        }

        if let Some(text) = node.get("text").and_then(|t| t.as_str()) {
            out.push_str(text);
        }
        if let Some(content) = node.get("content").and_then(|c| c.as_array()) {
            for child in content {
                extract_text_from_adf(child, out);
                let child_type = child.get("type").and_then(|t| t.as_str()).unwrap_or("");
                if child_type == "paragraph" || child_type == "heading" {
                    out.push('\n');
                }
            }
        }
    }
    let mut out = String::new();
    extract_text_from_adf(val, &mut out);
    let trimmed = out.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(convert_jira_code_blocks_to_markdown(trimmed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_markdown_code_blocks_to_jira_format() {
        let md = "متن قبل:\n```sql\nSELECT * FROM users;\n```\nمتن بعد.";
        let expected = "متن قبل:\n{code:sql}\nSELECT * FROM users;\n{code}\nمتن بعد.";
        assert_eq!(convert_markdown_code_blocks_to_jira(md), expected);

        let md_json = "```json\n{\"id\": 10, \"name\": \"test\"}\n```";
        let expected_json = "{code:json}\n{\"id\": 10, \"name\": \"test\"}\n{code}";
        assert_eq!(convert_markdown_code_blocks_to_jira(md_json), expected_json);

        let md_no_lang = "```\nplain code line\n```";
        let expected_no_lang = "{code}\nplain code line\n{code}";
        assert_eq!(
            convert_markdown_code_blocks_to_jira(md_no_lang),
            expected_no_lang
        );

        let md_multi = "توضیحات:\n```sql\nSELECT 1;\n```\nو سپس:\n```js\nconsole.log(2);\n```";
        let expected_multi = "توضیحات:\n{code:sql}\nSELECT 1;\n{code}\nو سپس:\n{code:javascript}\nconsole.log(2);\n{code}";
        assert_eq!(
            convert_markdown_code_blocks_to_jira(md_multi),
            expected_multi
        );
    }

    #[test]
    fn converts_jira_code_blocks_to_markdown_format() {
        let jira = "متن قبل:\n{code:sql}\nSELECT * FROM users;\n{code}\nمتن بعد.";
        let expected = "متن قبل:\n```sql\nSELECT * FROM users;\n```\nمتن بعد.";
        assert_eq!(convert_jira_code_blocks_to_markdown(jira), expected);

        let jira_with_title = "{code:sql|title=query.sql}\nSELECT 1;\n{code}";
        let expected_title = "```sql\nSELECT 1;\n```";
        assert_eq!(
            convert_jira_code_blocks_to_markdown(jira_with_title),
            expected_title
        );

        let jira_no_lang = "{code}\nsome code\n{code}";
        let expected_no_lang = "```\nsome code\n```";
        assert_eq!(
            convert_jira_code_blocks_to_markdown(jira_no_lang),
            expected_no_lang
        );
    }
}
