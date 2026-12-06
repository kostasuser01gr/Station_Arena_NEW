# Temporary V8.2 production acceptance overlay

This overlay does not replace the ordinary V8.2 application or assets.
Use the same Worker, D1 and existing SQLite DO namespace. It provides only
a ten-minute sustained, fixed-slot, non-scoring check, with a bounded 150-second setup allowance. Its scope is not an administrator.

* Production configuration is a short-lived secret, never in the repository
  or workflow. The independent random bearer grants only the test allowlist;
  a separate Worker-only HMAC key creates the internal session and slot data.
* The public client is never given its underlying app credential. It needs
  both the bearer and its own temporary opaque, HttpOnly cookie. No name lookup,
  real identity use, or public score/practice/exam route is exposed.
* There are exactly 25 deterministic slots, and each can initialize at most
  one strictly marked test profile. The single sandbox lobby is hardware-free,
  uses the actual existing room transport and expires with the grant.
* Closure retires that lobby, revokes its sessions and suspends the test
  identities without deleting any learner or historical data. Restore the
  previous verified, secret-free, production V8.2 version after the test.
  Persist only aggregate evidence. Do not retain or print session cookies.
* Confirm actual room convergence, reconnect, independent cookies, renewal,
  zero scores, zero real-account participation and retained rollback.
* No scoring verification is performed by this overlay: zero stored attempts
  and zero visible scores are asserted throughout.
