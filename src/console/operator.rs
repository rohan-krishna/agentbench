use crate::{actions::worlds::access, models::User};
use laravel::console::{Console, command};
use laravel::model::create;

/// Create a local operator or rotate their API token.
#[command("worlds:operator")]
async fn operator(console: &mut Console) -> laravel::Result<()> {
    let email = console
        .ask("Operator email")
        .required(true)
        .await?
        .trim()
        .to_lowercase();
    if email.len() > 254
        || email.contains(char::is_whitespace)
        || !email
            .split_once('@')
            .is_some_and(|(local, domain)| !local.is_empty() && !domain.is_empty() && !domain.contains('@'))
    {
        return Err(laravel::Error::msg("Enter a valid email address."));
    }
    let existing = User::query().filter(User::email.eq(&email)).first().await?;
    let password = console.password("Password").required(true).await?;
    let user = if let Some(user) = existing {
        if !laravel::hash::check(&password, &user.password).await {
            return Err(laravel::Error::msg("Authentication failed."));
        }
        if !console
            .confirm("Revoke existing operator tokens and issue a new one?")
            .await?
        {
            return Ok(());
        }
        user
    } else {
        if password.chars().count() < 12 || password.len() > 72 {
            return Err(laravel::Error::msg("Use at least 12 characters and at most 72 bytes."));
        }
        if console.password("Confirm password").required(true).await? != password {
            return Err(laravel::Error::msg("Passwords did not match."));
        }
        create!(User {
            name: "Operator",
            email,
            password: &password
        })
        .await?
    };
    let issued = access::rotate(&user).await?;
    console.line("Operator token · copy now, expires in 30 days");
    console.line(issued.token);
    Ok(())
}
