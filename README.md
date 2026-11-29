# OpenAI Ads Custom Audiences Tag for Google Tag Manager Server-Side

The **OpenAI Ads Custom Audiences Tag** for Google Tag Manager Server-Side lets you manage [OpenAI (ChatGPT) Ads Custom Audiences](https://developers.openai.com/ads/custom-audiences) from your server container. Because the OpenAI Ads API accepts people one at a time, the tag can fire on events and build an audience incrementally.

This tag supports three actions:

- **Add to Audience**: adds a user to one or more Custom Audiences (e.g. on a `purchase` or `generate_lead` event).
- **Remove from Audience**: removes a user from one or more Custom Audiences (e.g. on an `unsubscribe` event).
- **Create Empty Audience**: creates a new Custom Audience with no members, without uploading a placeholder file.

## How to use the OpenAI Ads Custom Audiences Tag

1. Import the template into your server container: go to **Templates**, click **New** under **Tag Templates**, open the three-dot menu, select **Import** and choose the `template.tpl` file.
2. Create an **Advertiser API key** in the **Settings** tab of [OpenAI Ads Manager](https://ads.openai.com). This is **not** the key used by the [OpenAI Ads Conversions API tag](https://github.com/stape-io/openai-capi-tag). Each key can only access the Custom Audiences of its own ad account.
3. If you don't have a Custom Audience yet, create one in OpenAI Ads Manager or with the **Create Empty Audience** action (see [Creating an empty audience](#creating-an-empty-audience)).
4. Create a tag, select the **Action** (`Add to Audience` or `Remove from Audience`) and add the **Audience ID(s)**.
5. Configure the **Audience Members** section. By default, the tag reads the user's email address and phone number from the Event Data and hashes them with SHA-256 before sending.
6. Add a trigger for the events that should add or remove the user (e.g. `purchase`, `generate_lead` or `unsubscribe`).

## Parameters

### Main Configuration

| Parameter                   | Description                                                                                                                                                                          |
| :-------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Action**                  | `Add to Audience`, `Remove from Audience` or `Create Empty Audience`.                                                                                                                |
| **Advertiser API Key**      | The OpenAI Ads Advertiser API key. It is sent as a Bearer token.                                                                                                                     |
| **Destination Audiences**   | (`Add`/`Remove` only) A list of Custom Audience IDs (e.g. `caud_123`). The tag sends one request per audience. All audiences must belong to the ad account of the API key.           |
| **Audience Name**           | (`Create` only) The name of the new audience. It must have at least 3 characters.                                                                                                    |
| **Audience Description**    | (`Create` only) An optional description of the new audience.                                                                                                                         |
| **Use Optimistic Scenario** | If `true`, the tag calls `gtmOnSuccess()` without waiting for the API response. This speeds up the container's response time, but the tag reports success even when a request fails. |

### Audience Members

These settings apply to the `Add to Audience` and `Remove from Audience` actions only.

- **User Mode**:
  - **Single User**: sends the identifiers of one user, typically the user who triggered the event.
  - **Multiple Users**: sends an array of identifiers in the OpenAI format. You can include up to **10,000 identifiers** per request.

- **Auto-map identifiers from Event Data** (Single User): if enabled, the tag reads the identifiers from these Event Data keys:

  | Identifier    | Event Data keys (in order of priority)                                                                   |
  | :------------ | :------------------------------------------------------------------------------------------------------- |
  | Email Address | `email`, `email_address`, `user_data.email`, `user_data.email_address`, `user_data.sha256_email_address` |
  | Phone Number  | `phone`, `phone_number`, `user_data.phone`, `user_data.phone_number`, `user_data.sha256_phone_number`    |

  A value can be a string, an array or an object of values. Each value is sent as a separate identifier.

- **User Identifiers** (Single User): a table to set `Email Address`, `Phone Number` and `Google Advertising ID (GAID)` values manually. Each value can be a single value or an array. Manual values take precedence over auto-mapped values of the same type. If a manual value resolves to empty, the tag uses the auto-mapped value instead.

- **Audience Members Identifiers Array** (Multiple Users): an array of objects in the OpenAI format, for example:

  ```json
  [
    { "identifier_type": "email", "identifier": "jane@example.com" },
    {
      "identifier_type": "phone_number_sha256",
      "identifier": "468a4b26753815290dc13ee82f453df24fd974c708542d1f3c497c7b4e7e4413"
    },
    { "identifier_type": "gaid", "identifier": "38400000-8cf0-11bd-b23e-10b96e40000d" }
  ]
  ```

  Supported `identifier_type` values: `email`, `phone`, `email_sha256`, `phone_number_sha256` and `gaid`.

- **Hash Email Addresses and Phone Numbers before sending** (enabled by default): if enabled, the tag normalizes raw email addresses and phone numbers, hashes them with SHA-256 and sends them as `email_sha256` and `phone_number_sha256`. Raw values then never leave your server container. If disabled, raw values are sent as `email` and `phone`, and OpenAI normalizes them.

## Supported Identifiers

The tag supports every identifier type accepted by the OpenAI Ads API:

| Identifier                   | Accepted input                                                                    | Sent as                                                               |
| :--------------------------- | :-------------------------------------------------------------------------------- | :-------------------------------------------------------------------- |
| Email address                | Raw                                                                               | `email_sha256` (hashing enabled) or `email` (hashing disabled)        |
| Hashed email address         | SHA-256 hex digest (64 characters)                                                | `email_sha256`                                                        |
| Phone number                 | Raw, in [E.164 format](https://en.wikipedia.org/wiki/E.164) with the country code | `phone_number_sha256` (hashing enabled) or `phone` (hashing disabled) |
| Hashed phone number          | SHA-256 hex digest (64 characters)                                                | `phone_number_sha256`                                                 |
| Google Advertising ID (GAID) | Raw UUID with dashes                                                              | `gaid` (never hashed)                                                 |

Normalization applied by the tag, following the [OpenAI guidelines](https://developers.openai.com/ads/custom-audiences):

- **Email address**: trimmed and lowercased. Dots and plus tags are kept. Values without exactly one `@` are dropped.
- **Phone number**: spaces, dashes, parentheses and periods are removed, and a leading `+` is added if missing. The number must include the country code, otherwise it won't match. Values with characters other than digits are dropped.
- **GAID**: trimmed and lowercased, with dashes kept. Invalid and zeroed-out (`00000000-0000-0000-0000-000000000000`) GAIDs are dropped.
- **Hashed values**: 64-character hex strings are detected and sent as is, lowercased. If you hash identifiers yourself, normalize them as above first.
- Duplicated identifiers are sent only once.

> ⚠️ Google's normalization removes dots from `gmail.com` and `googlemail.com` email addresses before hashing, but OpenAI's normalization keeps them. A GA4 `user_data.sha256_email_address` hash of such an address won't match in OpenAI. Send the raw email address when possible.

If no valid identifier is found, the tag doesn't send the request and fails.

## Creating an Empty Audience

The **Create Empty Audience** action calls `POST /custom_audiences` with only a name and an optional description, so no placeholder file is uploaded. You can then add members incrementally with the **Add to Audience** action.

<details>
  <summary>Click to expand</summary>

> - A new audience is created **every time the tag fires**. Fire it only once (e.g. with a trigger for a single test event in Preview mode), then pause or remove the tag.
> - The tag doesn't log the ID of the created audience (e.g. `caud_123`). Find it in OpenAI Ads Manager, or in the response body of the outgoing `POST /v1/custom_audiences` request in the **Request** tab of Preview mode.
> - Wait until the audience status is `ready` before adding members to it or using it.
> - An audience needs at least 25,000 matched users to be used for inclusion targeting. There is no minimum size for exclusion.

</details>

## Limitations

- Add and Remove requests are processed asynchronously by OpenAI. The API accepts the request and returns an operation with the `processing` status, so a successful tag execution means the request was accepted, not that the membership has already changed. Processing time depends on the input size.
- Each request carries a unique `Idempotency-Key` header, as required by the OpenAI Ads API.
- Custom Audiences are not supported in campaigns targeting the EEA and Switzerland.
- Only upload first-party data that you have the right to use for ads.

## Useful Resources

- [OpenAI Docs: Custom Audiences API](https://developers.openai.com/ads/custom-audiences)
- [OpenAI Help Center: Custom Audiences](https://help.openai.com/articles/20001346)

## Open Source

The **OpenAI Ads Custom Audiences Tag for GTM Server-Side** is developed and maintained by the [Stape Team](https://stape.io/) under the Apache 2.0 license.

### GTM Gallery Status

🔴 Not listed
