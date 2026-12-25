//! GitHub Device Flow & blueprint/secret helpers for zero-copy calendar publishing.

use serde::{Deserialize, Serialize};

pub const DEFAULT_GITHUB_CLIENT_ID: &str = "Ov23liExampleCalendriel";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DeviceCodePrompt {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BlueprintDraft {
    pub community: String,
    pub topic: String,
    pub time_zone: String,
    pub regions: Vec<String>,
    pub feeds: Vec<String>,
}

pub fn sanitize_yaml_line(input: &str) -> String {
    input
        .replace(['\r', '\n'], " ")
        .trim()
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
}

pub fn render_blueprint_yaml(draft: &BlueprintDraft) -> Result<String, String> {
    let community = sanitize_yaml_line(&draft.community);
    let topic = sanitize_yaml_line(&draft.topic);
    if community.is_empty() || topic.is_empty() {
        return Err(String::from("Community name and topic keywords are required"));
    }
    let slug: String = community
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let slug = if slug.is_empty() { String::from("community") } else { slug };
    let tz = sanitize_yaml_line(&draft.time_zone);
    let tz = if tz.is_empty() { String::from("America/Denver") } else { tz };

    let regions: Vec<String> = if draft.regions.is_empty() {
        vec![String::from("Statewide")]
    } else {
        draft.regions.iter().map(|r| sanitize_yaml_line(r)).filter(|r| !r.is_empty()).collect()
    };

    let mut out = vec![
        String::from("schema: colorado-startups.calendriel/v1"),
        format!("name: \"{community}\""),
        format!("slug: {slug}"),
        String::from("disclosure: \"Calendriel is an open-source AI-powered Hero Agent from Colorado Startups.\""),
        String::from("community:"),
        format!("  name: \"{community}\""),
        format!("  topic: \"{topic}\""),
        format!("  time_zone: \"{tz}\""),
        String::from("  window_days: 90"),
        String::from("  refresh_cron: \"0 */6 * * *\""),
        String::from("geography:"),
        String::from("  sub_regions:"),
    ];
    for label in regions {
        let rslug: String = label
            .to_ascii_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect::<String>()
            .split('-')
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("-");
        out.push(format!("    - slug: {}", if rslug.is_empty() { "region" } else { &rslug }));
        out.push(format!("      label: \"{label}\""));
        out.push(String::from("      cities: []"));
    }
    Ok(out.join("\n"))
}

pub fn validate_repo_name(repo: &str) -> Result<String, String> {
    let clean = repo.trim();
    if clean.is_empty()
        || clean.len() > 80
        || !clean.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
    {
        return Err(String::from("Repository name must use letters, digits, hyphens, underscores, or dots"));
    }
    Ok(clean.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_safe_blueprint_yaml_without_line_injection() {
        let yaml = render_blueprint_yaml(&BlueprintDraft {
            community: String::from("Boulder Builders\ninjected: true"),
            topic: String::from("AI & startups"),
            time_zone: String::from("America/Denver"),
            regions: vec![String::from("Boulder"), String::from("Denver")],
            feeds: vec![],
        })
        .expect("blueprint renders");
        assert!(yaml.contains("slug: boulder-builders-injected-true"));
        assert!(!yaml.contains("\ninjected: true"));
    }

    #[test]
    fn validates_github_repo_slugs() {
        assert_eq!(validate_repo_name("my-events").unwrap(), "my-events");
        assert!(validate_repo_name("../bad").is_err());
    }
}
