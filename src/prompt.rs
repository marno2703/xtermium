//! Lets background connection tasks ask the UI for passwords / confirmations.

use tokio::sync::oneshot;

/// (answer, remember)
pub type Reply = oneshot::Sender<Option<(String, bool)>>;

pub struct Request {
    pub title: String,
    pub text: String,
    /// None = yes/no confirmation; Some(secret) = text input.
    pub input: Option<bool>,
    /// What a question may say about itself beyond its title and text (`Extra`).
    pub extra: Extra,
    pub reply: Reply,
}

/// A question that carries its own button labels (a yes/no one: the "no" has the focus, so Enter
/// never means yes), or says that its answer can be remembered (a text one, with the checkbox's
/// label). Left empty, the page behaves as it always did: host keys and certificates focus Trust,
/// and only the title "Password" has the checkbox.
#[derive(Clone, Default)]
pub struct Extra {
    pub yes: Option<String>,
    pub no: Option<String>,
    pub remember: Option<String>,
}

#[derive(Clone)]
pub struct Prompter {
    tx: std::sync::mpsc::Sender<Request>,
}

impl Prompter {
    pub fn new() -> (Self, std::sync::mpsc::Receiver<Request>) {
        let (tx, rx) = std::sync::mpsc::channel();
        (Self { tx }, rx)
    }

    async fn send(&self, title: &str, text: String, input: Option<bool>, extra: Extra) -> Option<(String, bool)> {
        let (reply, rx) = oneshot::channel();
        self.tx.send(Request { title: title.into(), text, input, extra, reply }).ok()?;
        rx.await.ok().flatten()
    }

    pub async fn ask(&self, title: &str, text: String, secret: bool) -> Option<(String, bool)> {
        self.send(title, text, Some(secret), Extra::default()).await
    }

    /// A text question whose answer the person may keep (`remember` is the checkbox's words).
    pub async fn ask_remember(&self, title: &str, text: String, secret: bool, remember: &str) -> Option<(String, bool)> {
        self.send(title, text, Some(secret), Extra { remember: Some(remember.into()), ..Default::default() }).await
    }

    pub async fn confirm(&self, title: &str, text: String) -> bool {
        self.send(title, text, None, Extra::default()).await.is_some()
    }

    /// A yes/no question with its own buttons, for one that must not be answered by Enter alone:
    /// the page focuses `no`.
    pub async fn confirm_with(&self, title: &str, text: String, yes: &str, no: &str) -> bool {
        self.send(title, text, None, Extra { yes: Some(yes.into()), no: Some(no.into()), ..Default::default() }).await.is_some()
    }
}
