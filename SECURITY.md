# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it in private to the owners of the repository, with **Report a
vulnerability** on its Security tab where that is there.

Never send a real API token, a broker credential or an account number in a report.

## If you build on this package

- **The handler of `@traderspost/indicators/node` is open to whoever reaches it.** It only reads public numbers, but a `POST` makes your server
  download a file from Cboe, at most once in the gap you set. Put it behind the sign-in of your app when the server is online.
- **It only gives the indices it was told.** The name of an index becomes part of an address and of a file name, so anything that is not
  letters and digits is refused, and so is an index that is not in `indexes`.
- **The package sends nothing but the request for the file.** No token, no cookie and no detail of who asks goes to Cboe.
