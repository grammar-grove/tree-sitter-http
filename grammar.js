/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

const PREC = {
  VAR_COMMENT_PREFIX: 2,
  BODY_PREFIX: 2,
  RAW_BODY: 3,
  GRAPQL_JSON_PREFIX: 4,
  COMMENT_PREFIX: 5,
  RAW_COMMENT: 6,
  REQ_SEPARATOR: 9,
};

const WORD_CHAR = /[\p{L}\p{N}]/u;
const PUNCTUATION = /[^\n\r\p{Z}\p{L}\p{N}]/u;
const WS = /\p{Zs}+/u;
const NL = token(choice("\n", "\r", "\r\n"));
const LINE_TAIL = token(seq(/.*/, NL));
const ESCAPED = token(/\\[^\n\r]/);
// The blanks after the marker stop at the line break: a comment that crossed it would take the next line with it.
const COMMENT_START = choice(/#[\t\f\v\p{Zs}]*/u, /\/\/[\t\f\v\p{Zs}]*/u);
const COMMENT_TEXT = /[^@\t\f\v\p{Zs}\r\n][^\r\n]*/u;
const COMMENT_PREFIX = token(prec(PREC.COMMENT_PREFIX, COMMENT_START));

// A line ends at a line break or at the end of input. This is a function
// rather than a rule: a rule that can match nothing leaves an empty node at the
// end of input, which older tree-sitter runtimes abort on when reparsing.
function eol() {
  return choice(NL, eof());
}

// A token that includes its line break cannot match a last line that ends at
// the end of input, and `eof()` cannot be part of a token. So such a line is
// its text, followed by `eof()`.
function lastLine(precedence) {
  return seq(token(prec(precedence, /.+/)), eof());
}

module.exports = grammar({
  name: "http",

  extras: (_) => [],
  conflicts: ($) => [[$.target_url]],
  inline: ($) => [$._target_url_line, $.__body],

  rules: {
    document: ($) => repeat($.section),
    // NOTE: just for debugging purpose
    WORD_CHAR: (_) => WORD_CHAR,
    PUNCTUATION: (_) => PUNCTUATION,
    WS: (_) => WS,
    NL: (_) => NL,
    LINE_TAIL: (_) => LINE_TAIL,
    COMMENT_PREFIX: (_) => COMMENT_PREFIX,

    comment: ($) => choice($._plain_comment, $._var_comment),
    _plain_comment: (_) => seq(COMMENT_PREFIX, choice(LINE_TAIL, lastLine(0), eof())),
    _var_comment: ($) =>
      seq(
        COMMENT_PREFIX,
        token(prec(PREC.VAR_COMMENT_PREFIX, "@")),
        field("name", $.identifier),
        optional(seq(choice(WS, "="), optional(token(prec(1, WS))), field("value", $.value))),
        eol(),
      ),

    request_separator: ($) =>
      seq(
        token(prec(PREC.REQ_SEPARATOR, /###+\p{Zs}*/)),
        optional(token(prec(1, WS))),
        optional(field("value", $.value)),
        eol(),
      ),

    section: ($) => prec.right(choice(seq($.request_separator, optional($._section_content)), $._section_content)),

    // What precedes a request is a `repeat`: as right recursion it made parse time grow with the square of the
    // number of comment, variable and blank lines.
    _section_content: ($) =>
      prec.right(
        choice(
          seq(
            repeat1(choice($._blank_line, $.comment, $.variable_declaration, $.pre_request_script)),
            // field to easily find request node in each section
            optional($._message),
          ),
          $._message,
        ),
      ),
    _message: ($) => choice(field("request", $.request), field("response", $.response)),

    // LIST http verb is arbitrary and required to use vaultproject
    method: (_) => /(OPTIONS|GET|HEAD|POST|PUT|DELETE|TRACE|CONNECT|PATCH|LIST|GRAPHQL|WEBSOCKET)/,

    http_version: (_) => prec.dynamic(1, token(prec(0, /HTTP\/[\d\.]+/))),

    _target_url_line: ($) => repeat1(choice(WORD_CHAR, PUNCTUATION, $.variable, WS)),
    target_url: ($) => seq($._target_url_line, repeat(seq(NL, WS, $._target_url_line))),

    status_code: (_) => /[1-5]\d{2}/,
    status_text: (_) =>
      /(Continue|Switching Protocols|Processing|OK|Created|Accepted|Non-Authoritative Information|No Content|Reset Content|Partial Content|Multi-Status|Already Reported|IM Used|Multiple Choices|Moved Permanently|Found|See Other|Not Modified|Use Proxy|Switch Proxy|Temporary Redirect|Permanent Redirect|Bad Request|Unauthorized|Payment Required|Forbidden|Not Found|Method Not Allowed|Not Acceptable|Proxy Authentication Required|Request Timeout|Conflict|Gone|Length Required|Precondition Failed|Payload Too Large|URI Too Long|Unsupported Media Type|Range Not Satisfiable|Expectation Failed|I'm a teapot|Misdirected Request|Unprocessable Entity|Locked|Failed Dependency|Too Early|Upgrade Required|Precondition Required|Too Many Requests|Request Header Fields Too Large|Unavailable For Legal Reasons|Internal Server Error|Not Implemented|Bad Gateway|Service Unavailable|Gateway Timeout|HTTP Version Not Supported|Variant Also Negotiates|Insufficient Storage|Loop Detected|Not Extended|Network Authentication Required)/,
    __body: ($) =>
      seq(
        repeat1($._blank_line),
        prec.right(
          repeat(
            choice(
              alias($._var_comment, $.comment),
              field(
                "body",
                choice($.raw_body, $.multipart_form_data, $.xml_body, $.json_body, $.graphql_body, $._external_body),
              ),
              NL,
              $.res_handler_script,
              $.res_redirect,
            ),
          ),
        ),
      ),
    response: ($) =>
      prec.right(
        seq(
          $.http_version,
          WS,
          $.status_code,
          WS,
          optional($.status_text),
          eol(),
          repeat(field("header", $.header)),
          optional($.__body),
        ),
      ),

    request: ($) =>
      prec.right(
        seq(
          optional(seq(field("method", $.method), WS)),
          field("url", $.target_url),
          optional(seq(WS, field("version", $.http_version))),
          eol(),
          repeat(choice($.comment, field("header", $.header))),
          optional($.__body),
        ),
      ),

    query_param: ($) => prec.right(seq(field("key", $.value), optional(seq("=", optional(field("value", $.value)))))),

    header: ($) =>
      seq(
        field("name", $.header_entity),
        optional(WS),
        ":",
        optional(token(prec(1, WS))),
        optional(field("value", choice($.value))),
        eol(),
      ),

    // {{foo}} {{$bar}} {{ fizzbuzz }} {{$randomInt 1 10}} {{res.body.items[0].id}} {{$auth.token("id")}}
    variable: ($) =>
      seq(
        token(prec(1, "{{")),
        optional(WS),
        field("name", $.identifier),
        optional(choice(WS, field("arguments", $.variable_arguments))),
        token(prec(1, "}}")),
      ),
    // What follows the name on the same line: blank-separated arguments, or an index or call suffix.
    variable_arguments: (_) =>
      token(choice(/[\t\p{Zs}]+[^\t\p{Zs}\r\n{}][^\r\n{}]*/u, /[^\t\p{Zs}\r\n{}A-Za-z_.$\d\u00A1-\uFFFF-][^\r\n{}]*/u)),

    pre_request_script: ($) => seq("<", WS, choice($.script, $.path), choice(token(repeat1(NL)), eof())),
    res_handler_script: ($) =>
      seq(token(prec(PREC.REQ_SEPARATOR, ">")), WS, choice($.script, $.path), choice(token(repeat1(NL)), eof())),
    // As in the JetBrains HTTP client, a script ends at the first `%}`, on the line that opens it or a later one.
    script: (_) => seq(token(prec(1, "{%")), repeat(choice(token(/[^%\r\n]+/), token(/%/), NL)), token(prec(1, "%}"))),

    res_redirect: ($) =>
      seq(token(prec(PREC.REQ_SEPARATOR, />>!?/)), WS, field("path", $.path), choice(token(repeat1(NL)), eof())),

    variable_declaration: ($) =>
      seq(
        "@",
        field("name", $.identifier),
        optional(WS),
        "=",
        optional(token(prec(1, WS))),
        field("value", $.value),
        eol(),
      ),

    xml_body: ($) => seq(token(prec(PREC.BODY_PREFIX, /<[^\s@]/)), $._raw_body),

    json_body: ($) => seq(token(prec(PREC.BODY_PREFIX, /[{\[]\s+/)), $._raw_body),

    graphql_body: ($) => prec.right(seq($.graphql_data, optional(alias($.graphql_json_body, $.json_body)))),
    graphql_data: ($) =>
      seq(
        token(
          prec(
            PREC.BODY_PREFIX,
            seq(
              choice("query", "mutation"),
              choice(
                seq(WS, /.*\{/),
                // Variable definitions may span lines.
                seq(optional(WS), /[^\r\n(){]*\([^()]*\)[^\r\n(){]*\{/),
              ),
              NL,
            ),
          ),
        ),
        $._raw_body,
      ),
    graphql_json_body: ($) => seq(token(prec(PREC.GRAPQL_JSON_PREFIX, /[{\[]\s+/)), $._raw_body),

    _external_body: ($) => seq($.external_body, eol()),
    external_body: ($) =>
      seq(
        token(prec(PREC.BODY_PREFIX, "<")),
        optional(seq("@", optional(field("name", $.identifier)))),
        WS,
        field("path", $.path),
      ),

    multipart_form_data: ($) =>
      prec.right(
        seq(
          token(prec(PREC.BODY_PREFIX, "--")),
          choice(token(prec(1, LINE_TAIL)), lastLine(1)),
          repeat(
            choice(
              $.comment,
              alias($._raw_comment_line, $.comment),
              seq($.external_body, choice(WS, eol())),
              token(prec(2, /<[^\s@]/)),
              token(prec(2, "--")),
              token(prec(2, /[{\[]\s+/)),
              token(prec(1, LINE_TAIL)),
              lastLine(1),
              token(prec(2, NL)),
            ),
          ),
        ),
      ),

    raw_body: ($) =>
      prec.right(seq(choice(token(prec(1, seq(/.+/, NL))), lastLine(1), $._raw_comment_line), optional($._raw_body))),
    _raw_body: ($) =>
      prec.right(
        seq(
          choice(
            token(prec(PREC.RAW_BODY, LINE_TAIL)),
            // Not PREC.RAW_BODY: a token that wins every conflict is
            // also lexed during error recovery, where it turns whole
            // lines into errors.
            lastLine(PREC.BODY_PREFIX),
            $._raw_comment_line,
          ),
          optional($._raw_body),
        ),
      ),
    // A body line that starts with a comment marker but declares no variable. It is a single token so that the
    // parser does not have to end the body before it has seen whether an `@` follows the marker.
    _raw_comment_line: ($) => choice($._raw_comment, seq($._raw_comment_text, eof())),
    _raw_comment: (_) =>
      token(prec(PREC.RAW_COMMENT, seq(COMMENT_START, optional(COMMENT_TEXT), choice("\n", "\r", "\r\n")))),
    _raw_comment_text: (_) => token(prec(PREC.RAW_COMMENT, seq(COMMENT_START, COMMENT_TEXT))),
    header_entity: (_) => /[\w\-]+/,
    identifier: (_) => /[A-Za-z_.\$\d\u00A1-\uFFFF-]+/,
    path: ($) => prec.right(repeat1(choice(WORD_CHAR, PUNCTUATION, $.variable, ESCAPED))),
    value: ($) => repeat1(choice(WORD_CHAR, PUNCTUATION, $.variable, WS)),
    _blank_line: (_) => seq(optional(WS), token(prec(-1, NL))),
  },
});
