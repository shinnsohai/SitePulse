# Compare faces on the server

The phone extracts the face descriptor, which keeps recognition free of API costs, but the server does the comparison with the enrolled descriptor. The spec suggested comparing in the browser. That would send every worker's biometric template to their phone and let a tampered page report any result it liked.

## Consequences

A tampered phone can still send a copied descriptor, so the stored photo remains the real evidence. Neither approach detects a printed photo.
