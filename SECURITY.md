# Security policy

## What this app holds

The app stores the user's CSNet Manager user name and password in its settings on their Homey, and sends them only to CSNet Manager (`https://www.csnetmanager.com`) to sign in. It opens no port, calls no other service, and needs no Homey permission. It follows a redirect only on CSNet Manager's own site over HTTPS, so the session cookies and the login form never go elsewhere, and it forgets the credentials when the last device is deleted.

Anyone who can sign in to CSNet Manager with those credentials can change the heating and hot water of the installation. A weakness that could expose the credentials, send them elsewhere, or let someone else send orders is a security issue.

## Supported versions

Only the latest version published on the Homey App Store gets fixes.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's [private vulnerability reporting](https://github.com/Volfieldd/homey-csnet/security/advisories/new) instead, with:

- what an attacker could do, and under which conditions;
- how to reproduce it;
- the app version and Homey version.

You will get an answer within a week. Once a fix is published, the advisory is made public and you are credited, unless you prefer otherwise.

A weakness of CSNet Manager itself is Hitachi's to fix: report it to Hitachi.
