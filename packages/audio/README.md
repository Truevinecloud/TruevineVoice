# @truevine/audio

Framework-agnostic audio ports, validation and provider adapters. The application
persists organization-scoped metadata in PostgreSQL and stores private audio
objects through the `AudioObjectStore` port. Provider SDKs live only beneath
`src/adapters/<provider>/`.

`AudioObjectStore.backend` tells the service where new writes go. The application
defaults to private PostgreSQL BYTEA storage and exposes an opt-in S3-compatible
adapter. Reads route by the asset's persisted backend, and playback is authorized
by the API's tenant-scoped content route. S3 uploads use SSE and never expose a
public object URL; the adapter can issue short-lived signed URLs, but the API
does not publish them. Credentials come from the runtime AWS credential chain and
never belong in source or browser code. Amazon Polly is an opt-in adapter and is
not activated by this package.
