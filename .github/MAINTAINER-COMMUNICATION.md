# Maintainer communication

## GitHub

- Prefer `gh`, including `gh api`. Use repository templates for contributions to other projects and verify issue and PR destinations independently.
- File issues for SiYuan-maintained dependencies in `siyuan-note/siyuan`. Implement and test changes in the dependency repository and link the commits or PRs back. Obtain authorization before moving an existing issue.
- Use English issue titles. Describe bug symptoms objectively. Prefer `Improve ...` for improvements and `Support ...` for new capabilities. Start a maintainer-authored SiYuan issue's Chinese body with its Chinese title, then include the relevant problem, evidence, compatibility decisions and acceptance criteria in task-specific prose. When renaming an issue, prepend the previous title and a blank line to the existing body.
- Make published text stand alone and verify links and references before relying on them. Include relevant conclusions, evidence and verification limits in replies. For Chinese discussions reply in Chinese. For other discussions use the discussion language and Chinese.
- Verify the item identity and requested title, body, state or base changes after writing. Include labels when authorized and supported by the payload. For a label-only request, submission completes the GitHub action.
- For non-ASCII writes on Windows or when shell encoding is uncertain, use a unique temporary UTF-8 JSON file with `gh api --method <method> "<endpoint>" --input "<path>"`. Read back the result, compare the parsed fields and whitespace allowing line-ending normalization, then remove the temporary file. Verify remote state before retrying a failed write.
- Capture UTF-8 output directly with Node or Python, or handle the BOM when using PowerShell 5.1 file output. Use `--jq` for reads of a single text field, removing only the trailing command newline.

## LD246

- Use `User-Agent: SiYuan-Coding-Agent` with `ld246.com`. Read article details from `GET /api/v2/article/{articleId}?p=1` (`data.article`), incrementing `p` for replies. Read Markdown from `GET /article/raw/{articleId}`.
- Send `POST /api/v2/comment` with `articleId` and `commentContent`. Include `commentOriginalCommentId` for a reply to a comment. Update your own comment with `PUT /api/v2/comment/{commentId}` and `commentContent`. Use `commentContentType: "markdown"` for Markdown and omit `commentVisible` to preserve visibility.
- Authenticate with `Authorization: token <LD_TOKEN>` from the environment. On Windows check process, user and machine scopes in order. Keep credentials out of output. Check HTTP status and JSON `code` (`0` is success), report authentication failures and read back any changes.
