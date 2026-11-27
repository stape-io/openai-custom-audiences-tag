const encodeUriComponent = require('encodeUriComponent');
const generateRandom = require('generateRandom');
const getAllEventData = require('getAllEventData');
const getRequestHeader = require('getRequestHeader');
const getType = require('getType');
const JSON = require('JSON');
const logToConsole = require('logToConsole');
const makeString = require('makeString');
const Object = require('Object');
const Promise = require('Promise');
const sendHttpRequest = require('sendHttpRequest');
const sha256Sync = require('sha256Sync');

/*==============================================================================
==============================================================================*/

const API_BASE_URL = 'https://api.ads.openai.com/v1';
const IDENTIFIERS_LENGTH_LIMIT = 10000;
const eventData = getAllEventData();
const useOptimisticScenario = isUIFieldTrue(data.useOptimisticScenario);

if (shouldExitEarly(data, eventData)) {
  return data.gtmOnSuccess();
}

const isCreateAction = data.audienceAction === 'create';
const requestBody = isCreateAction
  ? getCreateAudienceRequestBody(data)
  : getAudienceMembersRequestBody(data, eventData);
const audienceIds = isCreateAction ? [] : getAudienceIds(data);

const invalidFields = validateRequestData(data, audienceIds, requestBody);
if (invalidFields) {
  log({
    Name: 'OpenAICustomAudiences',
    Type: 'Message',
    EventName: data.audienceAction,
    Message: '🛑 [ERROR] Request was not sent.',
    Reason: invalidFields
  });

  return data.gtmOnFailure();
}

sendRequests(data, generateRequestUrls(data, audienceIds), requestBody);

if (useOptimisticScenario) {
  return data.gtmOnSuccess();
}

/*==============================================================================
  Vendor related functions
==============================================================================*/

function getCreateAudienceRequestBody(data) {
  const requestBody = {
    name: isValidValue(data.audienceName) ? makeString(data.audienceName).trim() : ''
  };

  if (isValidValue(data.audienceDescription)) {
    requestBody.description = makeString(data.audienceDescription);
  }

  return requestBody;
}

function getAudienceIds(data) {
  const audienceIds = [];
  if (getType(data.audiencesList) !== 'array') return audienceIds;

  data.audiencesList.forEach((row) => {
    if (getType(row) !== 'object' || !isValidValue(row.audienceId)) return;
    const audienceId = makeString(row.audienceId).trim();
    if (audienceId && audienceIds.indexOf(audienceId) === -1) audienceIds.push(audienceId);
  });

  return audienceIds;
}

function getEmailFromEventData(eventData) {
  const eventDataUserData = eventData.user_data || {};
  return (
    eventData.email ||
    eventData.email_address ||
    eventDataUserData.email ||
    eventDataUserData.email_address ||
    eventDataUserData.sha256_email_address
  );
}

function getPhoneNumberFromEventData(eventData) {
  const eventDataUserData = eventData.user_data || {};
  return (
    eventData.phone ||
    eventData.phone_number ||
    eventDataUserData.phone ||
    eventDataUserData.phone_number ||
    eventDataUserData.sha256_phone_number
  );
}

function getSingleUserIdentifiers(data, eventData) {
  const valuesByType = { email: [], phone: [], gaid: [] };

  if (isUIFieldTrue(data.autoMapUserIdentifiers)) {
    valuesByType.email = itemizeInput(getEmailFromEventData(eventData));
    valuesByType.phone = itemizeInput(getPhoneNumberFromEventData(eventData));
  }

  // Manually specified identifiers take precedence over the auto-mapped ones of the same type.
  if (getType(data.userIdentifiersList) === 'array') {
    data.userIdentifiersList.forEach((row) => {
      if (getType(row) !== 'object' || Object.keys(valuesByType).indexOf(row.type) === -1) return;
      const values = itemizeInput(row.value);
      if (values.length > 0) valuesByType[row.type] = values;
    });
  }

  const identifiers = [];
  Object.keys(valuesByType).forEach((type) => {
    valuesByType[type].forEach((value) => {
      identifiers.push({ identifier_type: type, identifier: value });
    });
  });

  return identifiers;
}

function getMultipleUsersIdentifiers(data) {
  if (getType(data.audienceMembers) !== 'array') return [];
  return data.audienceMembers.filter((identifier) => getType(identifier) === 'object');
}

function normalizeIdentifier(rawIdentifier, shouldHash) {
  const identifierTypesConfig = {
    email: { baseType: 'email', hashedType: 'email_sha256' },
    email_sha256: { baseType: 'email', hashedType: 'email_sha256' },
    phone: { baseType: 'phone', hashedType: 'phone_number_sha256' },
    phone_number_sha256: { baseType: 'phone', hashedType: 'phone_number_sha256' },
    gaid: { baseType: 'gaid' }
  };
  const identifierType = rawIdentifier.identifier_type;
  const typeConfig = identifierTypesConfig[identifierType];
  if (getType(typeConfig) !== 'object') return;

  const valueType = getType(rawIdentifier.identifier);
  if (valueType !== 'string' && valueType !== 'number') return;

  let value = makeString(rawIdentifier.identifier).trim();
  if (!value || value === 'undefined' || value === 'null') return;

  if (typeConfig.baseType === 'gaid') {
    value = normalizeGaid(value);
    if (!value) return;
    return { identifier_type: 'gaid', identifier: value };
  }

  if (isSHA256HexHashed(value)) {
    return { identifier_type: typeConfig.hashedType, identifier: value.toLowerCase() };
  }

  value = typeConfig.baseType === 'email' ? normalizeEmail(value) : normalizePhoneNumber(value);
  if (!value) return;

  // An explicit hashed identifier type (Multiple Users mode) is always hashed.
  if (shouldHash || identifierType === typeConfig.hashedType) {
    return { identifier_type: typeConfig.hashedType, identifier: hashData(value) };
  }

  return { identifier_type: typeConfig.baseType, identifier: value };
}

function getAudienceMembersRequestBody(data, eventData) {
  const rawIdentifiers =
    data.userMode === 'multiple'
      ? getMultipleUsersIdentifiers(data)
      : getSingleUserIdentifiers(data, eventData);
  const shouldHash = isUIFieldTrue(data.hashUserIdentifiers);
  const seenIdentifiers = {};
  const identifiers = [];

  rawIdentifiers.forEach((rawIdentifier) => {
    const identifier = normalizeIdentifier(rawIdentifier, shouldHash);
    if (!identifier) return;

    const identifierKey = identifier.identifier_type + ':' + identifier.identifier;
    if (seenIdentifiers[identifierKey]) return;
    seenIdentifiers[identifierKey] = true;

    identifiers.push(identifier);
  });

  return { identifiers: identifiers };
}

function validateRequestData(data, audienceIds, requestBody) {
  if (!isValidValue(data.apiKey) || !makeString(data.apiKey).trim()) {
    return 'Advertiser API Key is required.';
  }

  if (data.audienceAction === 'create') {
    if (requestBody.name.length < 3) return 'Audience Name must contain at least 3 characters.';
    return;
  }

  if (audienceIds.length === 0) return 'At least 1 Audience ID must be specified.';

  const identifiersLength = requestBody.identifiers.length;
  if (identifiersLength === 0) {
    return 'At least 1 valid Audience Member identifier must be specified.';
  }

  if (identifiersLength > IDENTIFIERS_LENGTH_LIMIT) {
    return (
      'Audience Member identifiers list length must be at most ' +
      IDENTIFIERS_LENGTH_LIMIT +
      '. Current is: ' +
      identifiersLength
    );
  }
}

function generateRequestUrls(data, audienceIds) {
  if (data.audienceAction === 'create') return [API_BASE_URL + '/custom_audiences'];

  return audienceIds.map((audienceId) => {
    return API_BASE_URL + '/custom_audiences/' + enc(audienceId) + '/' + data.audienceAction;
  });
}

function generateRequestOptions(data) {
  return {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + makeString(data.apiKey).trim(),
      'Content-Type': 'application/json',
      // Must be unique per operation. OpenAI may return the original operation for a reused key.
      'Idempotency-Key': generateUUID()
    }
  };
}

function logCreateAudienceResult(requestBody, result, isSuccess) {
  const dataToLog = {
    Name: 'OpenAICustomAudiences',
    Type: 'Message',
    EventName: 'create',
    AudienceName: requestBody.name
  };

  if (isSuccess) {
    const responseBody = (getType(result.body) === 'string' && JSON.parse(result.body)) || {};
    dataToLog.Message =
      '✅ Custom Audience created. Wait until its status is "ready" before adding members.';
    dataToLog.AudienceId = responseBody.id;
    dataToLog.AudienceStatus = responseBody.status;
  } else {
    dataToLog.Message = '🛑 [ERROR] Custom Audience was not created.';
    dataToLog.Reason =
      result && result.statusCode
        ? 'Status code: ' + result.statusCode + '. Response body: ' + result.body
        : JSON.stringify(result);
  }

  log(dataToLog);
}

function sendRequests(data, requestUrls, requestBody) {
  const requestBodyString = JSON.stringify(requestBody);

  const requests = requestUrls.map((requestUrl) => {
    return sendHttpRequest(requestUrl, generateRequestOptions(data), requestBodyString)
      .then((result) => {
        const isSuccess = result.statusCode >= 200 && result.statusCode < 300;
        if (isCreateAction) logCreateAudienceResult(requestBody, result, isSuccess);
        return isSuccess;
      })
      .catch((result) => {
        if (isCreateAction) logCreateAudienceResult(requestBody, result, false);
        return false;
      });
  });

  Promise.all(requests)
    .then((results) => {
      if (useOptimisticScenario) return;
      const someRequestFailed = results.some((isSuccess) => !isSuccess);
      return someRequestFailed ? data.gtmOnFailure() : data.gtmOnSuccess();
    })
    .catch(() => {
      if (!useOptimisticScenario) return data.gtmOnFailure();
    });
}

/*==============================================================================
  Helpers
==============================================================================*/

function shouldExitEarly(data, eventData) {
  if (!isConsentGivenOrNotRequired(data, eventData)) return true;

  const url = eventData.page_location || getRequestHeader('referer');
  if (url && url.lastIndexOf('https://gtm-msr.appspot.com/', 0) === 0) return true;

  return false;
}

function enc(data) {
  if (['null', 'undefined'].indexOf(getType(data)) !== -1) data = '';
  return encodeUriComponent(makeString(data));
}

function itemizeInput(input) {
  const type = getType(input);
  let items = [];
  if (type === 'array') items = input;
  else if (type === 'object') items = Object.values(input);
  else if (type === 'string' || type === 'number') items = [input];
  return items.filter((item) => isValidValue(item));
}

function normalizeEmail(email) {
  // OpenAI keeps dots and plus tags. It only trims and lowercases the email address.
  const normalizedEmail = email.toLowerCase();
  if (normalizedEmail.split('@').length !== 2) return;
  return normalizedEmail;
}

function normalizePhoneNumber(phoneNumber) {
  // E.164 format: '+' followed by the country code and the subscriber number.
  let normalizedPhoneNumber = phoneNumber;
  [' ', '-', '(', ')', '.'].forEach((character) => {
    normalizedPhoneNumber = normalizedPhoneNumber.split(character).join('');
  });
  if (normalizedPhoneNumber.charAt(0) !== '+') normalizedPhoneNumber = '+' + normalizedPhoneNumber;
  if (normalizedPhoneNumber.match('^\\+[0-9]+$') === null) return;
  return normalizedPhoneNumber;
}

function normalizeGaid(gaid) {
  // GAID must be sent raw (not hashed), lowercased, with dashes, and must not be the zeroed out ID.
  const normalizedGaid = gaid.toLowerCase();
  const gaidRegex = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  if (normalizedGaid.match(gaidRegex) === null) return;
  if (normalizedGaid === '00000000-0000-0000-0000-000000000000') return;
  return normalizedGaid;
}

function isSHA256HexHashed(value) {
  if (!value) return false;
  return makeString(value).match('^[A-Fa-f0-9]{64}$') !== null;
}

function hashData(value) {
  return sha256Sync(makeString(value), { outputEncoding: 'hex' });
}

function generateUUID() {
  const hexCharacters = '0123456789abcdef';
  let uuid = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) uuid += '-';
    else if (i === 14) uuid += '4';
    else if (i === 19) uuid += hexCharacters.charAt(generateRandom(8, 11));
    else uuid += hexCharacters.charAt(generateRandom(0, 15));
  }
  return uuid;
}

function isValidValue(value) {
  const valueType = getType(value);
  return valueType !== 'null' && valueType !== 'undefined' && value !== '' && value === value;
}

function isUIFieldTrue(field) {
  return [true, 'true'].indexOf(field) !== -1;
}

function isConsentGivenOrNotRequired(data, eventData) {
  if (data.adStorageConsent !== 'required') return true;
  if (eventData.consent_state) return !!eventData.consent_state.ad_storage;
  const xGaGcs = eventData['x-ga-gcs'] || ''; // x-ga-gcs is a string like "G110"
  return xGaGcs[2] === '1';
}

function log(rawDataToLog) {
  rawDataToLog.TraceId = getRequestHeader('trace-id');
  logToConsole(JSON.stringify(rawDataToLog));
}
