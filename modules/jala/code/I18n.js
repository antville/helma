//
// Jala Project [http://opensvn.csie.org/traccgi/jala]
//
// Copyright 2004 ORF Online und Teletext GmbH
//
// Licensed under the Apache License, Version 2.0 (the ``License'');
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//    http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an ``AS IS'' BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//
// $Revision$
// $LastChangedBy$
// $LastChangedDate$
// $HeadURL$
//

/**
 * @fileoverview Methods and macros for internationalization
 * of Helma applications.
 */

// Define the global namespace for Jala modules
if (!global.jala) {
   global.jala = {};
}

/**
 * Constructs a new instance of jala.I18n
 * @class This class provides various functions and macros for
 * internationalization of Helma applications.
 * @constructor
 * @type jala.I18n
 */
jala.I18n = function() {
   /**
    * The default object containing the messages.
    * @ignore
    */
   var messages = global.messages;

   /**
    * The default method for retrieving the locale.
    * @ignore
    */
   var localeGetter = function() {
      return java.util.Locale.getDefault();
   };

   /**
    * Overwrite the default object containing
    * the messages (ie. a vanilla EcmaScript object).
    * @param {Object} msgObject The object containing the messages
    */
   this.setMessages = function(msgObject) {
      messages = msgObject;
      jala.I18n.catalogs = null;
   };

   /**
    * Get the message object.
    * @returns The object containing the messages
    * @type Object
    */
   this.getMessages = function() {
      return messages;
   };

   /**
    * Set the method for retrieving the locale.
    * @param {Function} func The getter method
    */
   this.setLocaleGetter = function(func) {
      if (func && func.constructor == Function) {
         localeGetter = func;
      } else {
         throw Error("Getter method to retrieve locale must be a function");
      }
      return;
   };

   /**
    * Get the method for retrieving the locale.
    * @returns The getter method
    * @type Function
    */
   this.getLocaleGetter = function() {
      return localeGetter;
   };

   return this;
};

/**
 * The default handler containing the messages.
 * @ignore
 */
jala.I18n.HANDLER = global;

/** @ignore */
jala.I18n.prototype.toString = function() {
   return "[Jala i18n]";
};

/**
 * Set (overwrite) the default handler containing
 * the messages (ie. a vanilla EcmaScript object).
 * @param {Object} handler The handler containing the message object
 * @deprecated Use {@link #setMessages} instead
 */
jala.I18n.prototype.setHandler = function(handler) {
   this.setMessages(handler.messages);
   return;
};

/**
 * Returns the locale for the given id, which is expected to follow
 * the form <code>language[_COUNTRY][_variant]</code>, where <code>language</code>
 * is a valid ISO Language Code (eg. "de"), <code>COUNTRY</code> a valid ISO
 * Country Code (eg. "AT"), and variant an identifier for the variant to use.
 * @returns The locale for the given id
 * @type java.util.Locale
 */
jala.I18n.prototype.getLocale = function(localeId) {
   if (localeId) {
      if (localeId.indexOf("_") > -1) {
         var arr = localeId.split("_");
         if (arr.length == 3) {
            return new java.util.Locale(arr[0], arr[1], arr[2]);
         } else {
            return new java.util.Locale(arr[0], arr[1]);
         }
      } else {
         return new java.util.Locale(localeId);
      }
   }
   return java.util.Locale.getDefault();
}

/**
 * Language codes which Java replaces with their current equivalents,
 * but which may still be used as names of message catalogs.
 * @ignore
 */
jala.I18n.LEGACY_LANGUAGES = {
   "he": "iw",
   "id": "in",
   "yi": "ji"
};

/**
 * Reads a message catalog compiled by GNU msgfmt.
 * @param {String} path The path of the .mo file
 * @returns The catalog: translations by message ID, which is prefixed by
 * the context and "\u0004" if there is one. Translations of messages with
 * plural forms are arrays. The catalog header is stored with the key "".
 * @type Object
 */
jala.I18n.readMoFile = function(path) {
   var bytes = java.nio.file.Files.readAllBytes(new java.io.File(path).toPath());
   var buffer = java.nio.ByteBuffer.wrap(bytes);
   // the magic number tells the byte order of the file
   var magic = buffer.getInt(0);
   if (magic === (0xde120495 | 0)) {
      buffer.order(java.nio.ByteOrder.LITTLE_ENDIAN);
   } else if (magic !== (0x950412de | 0)) {
      throw Error("Not a message catalog: " + path);
   }

   // each string is referenced by its length and offset in one of two tables
   var getString = function(table, index) {
      var length = buffer.getInt(table + index * 8);
      var offset = buffer.getInt(table + index * 8 + 4);
      return String(new java.lang.String(bytes, offset, length, "UTF-8"));
   };

   var count = buffer.getInt(8);
   var originals = buffer.getInt(12);
   var translations = buffer.getInt(16);
   var catalog = {};
   for (var i=0; i<count; i++) {
      // plural forms are separated by null characters
      var original = getString(originals, i).split("\u0000");
      var translation = getString(translations, i);
      catalog[original[0]] = original.length > 1 ? translation.split("\u0000") : translation;
   }
   return catalog;
};

/**
 * Returns the index of the plural form to use for an amount, according
 * to the "Plural-Forms" header of the catalog.
 * @param {Object} catalog The message catalog
 * @param {Number} amount The amount
 * @returns The index of the plural form
 * @type Number
 */
jala.I18n.getPluralIndex = function(catalog, amount) {
   var header = catalog[""] || "";
   var match = header.match(/^Plural-Forms:.*?\bplural\s*=([^;\n]+)/im);
   // only accept the characters of a C expression, as it gets evaluated
   if (match && /^[n\d\s()?:<>=!&|%*\/+\-]+$/.test(match[1])) {
      return new Function("n", "return Number(" + match[1] + ");")(amount);
   }
   return amount != 1 ? 1 : 0;
};

/**
 * Reads all .mo files in a directory and adds them to the messages.
 * The name of each file is used as the language tag of its catalog.
 * @param {String} path The path of the directory
 */
jala.I18n.prototype.loadCatalogs = function(path) {
   var messages = this.getMessages() || {};
   var files = new java.io.File(path).listFiles();
   for (var i=0; files && i<files.length; i++) {
      var name = String(files[i].getName());
      if (name.slice(-3) === ".mo") {
         messages[name.slice(0, -3)] = jala.I18n.readMoFile(files[i].getPath());
      }
   }
   this.setMessages(messages);
   return;
};

/**
 * Tries to "translate" the given message key into a localized
 * message.
 * @param {String} key The message to translate (required)
 * @param {String} plural The plural form of the message to translate
 * @param {Number} amount A number to determine whether to use the
 * singular or plural form of the message
 * @returns The localized message or the appropriate key if no
 * localized message was found
 * @type String
 */
jala.I18n.prototype.translate = function(singularKey, pluralKey, amount) {
   if (arguments.length < 3) {
      pluralKey = null;
   }
   return this.translateWithContext(null, singularKey, pluralKey, amount);
};

/**
 * Like translate(), but for a message in a certain context.
 * @param {String} context The context of the message, or null
 * @param {String} singularKey The message to translate (required)
 * @param {String} pluralKey The plural form of the message, or null
 * @param {Number} amount A number to determine which plural form to use
 * @returns The localized message or the appropriate key if no
 * localized message was found
 * @type String
 */
jala.I18n.prototype.translateWithContext = function(context, singularKey, pluralKey, amount) {
   if (!singularKey) {
      return null;
   }
   var isPlural = pluralKey != null;
   var fallback = isPlural && amount != 1 ? pluralKey : singularKey;
   // use the getter method for retrieving the locale
   var locale = this.getLocaleGetter()();
   var catalog = this.getCatalog(locale);
   if (!catalog) {
      app.logger.debug("jala.i18n.translate(): Can't find message catalog for locale '" + locale + "'");
      return fallback;
   }

   var get = function(key) {
      return Object.prototype.hasOwnProperty.call(catalog, key) ? catalog[key] : null;
   };

   var translation = get(context ? context + "\u0004" + singularKey : singularKey);
   if (translation instanceof Array) {
      translation = translation[isPlural ? jala.I18n.getPluralIndex(catalog, amount) : 0];
   } else if (context) {
      // catalogs generated by PoParser.js append the context to the message
      translation = translation || get(singularKey + " // " + context);
   } else if (isPlural && amount != 1) {
      // catalogs generated by PoParser.js have a separate entry for the plural
      translation = get(pluralKey);
   }

   if (!translation) {
      app.logger.debug("jala.i18n.translate(): Can't find message '" +
                       fallback + "' for locale '" + locale + "'");
      return fallback;
   }
   return translation;
};

/**
 * Helper method to get the message catalog
 * corresponding to the actual locale. If there is none for the
 * locale, less specific ones are tried, eg. "de" for "de-AT".
 * @params {java.util.Locale} locale
 * @returns The message catalog.
 */
jala.I18n.prototype.getCatalog = function(locale) {
   if (!jala.I18n.catalogs) {
      jala.I18n.catalogs = {};
   }

   var catalog = jala.I18n.catalogs[locale];

   if (catalog) return catalog;

   var messages = this.getMessages();

   if (locale && messages) {
      var parts = String(locale.toLanguageTag()).split("-");
      while (!catalog && parts.length > 0) {
         var legacy = jala.I18n.LEGACY_LANGUAGES[parts[0]];
         catalog = messages[parts.join("-")] ||
               (legacy && messages[[legacy].concat(parts.slice(1)).join("-")]);
         parts.pop();
      }
      jala.I18n.catalogs[locale] = catalog;
   }

   return catalog;
};

/**
 * Converts the message passed as argument into an instance
 * of java.text.MessageFormat, and formats it using the
 * replacement values passed.
 * @param {String} message The message to format
 * @param {Array} values An optional array containing replacement values
 * Apostrophes are kept as they are, they do not quote anything.
 * @returns The formatted message or, if the formatting fails, the
 * message passed as argument.
 * @type String
 * @see http://java.sun.com/j2se/1.5.0/docs/api/java/text/MessageFormat.html
 */
jala.I18n.prototype.formatMessage = function(message, values) {
   if (message) {
      var args = null;
      if (values != null && values.length > 0) {
         args = java.lang.reflect.Array.newInstance(java.lang.Object, values.length);
         var arg;
         for (var i=0;i<values.length;i++) {
            if ((arg = values[i]) != null) {
               // MessageFormat can't deal with javascript date objects
               // so we need to convert them into java.util.Date instances
               if (arg instanceof Date) {
                  args[i] = new java.util.Date(arg.getTime());
               } else {
                  args[i] = arg;
               }
            }
         }
      }
      // use the getter method for retrieving the locale
      var locale = this.getLocaleGetter()();
      // format the message
      try {
         // MessageFormat drops single apostrophes, so they need to be doubled
         var pattern = String(message).replace(/''?/g, "''");
         var msgFormat = new java.text.MessageFormat(pattern, locale);
         return String(msgFormat.format(args));
      } catch (e) {
         app.logger.warn("jala.i18n.formatMessage(): Unable to format message '"
                         + message + "', reason: " + e, e.javaException);
         return message;
      }
   }
   return null;
};

/**
 * Returns a localized message for the message key passed as
 * argument. If no localization is found, the message key
 * is returned. Any additional arguments passed to this function
 * will be used as replacement values during message rendering.
 * To reference these values the message can contain placeholders
 * following "{number}" notation, where <code>number</code> must
 * match the number of the additional argument (starting with zero).
 * @param {String} key The message to localize
 * @returns The translated message
 * @type String
 * @see #translate
 * @see #formatMessage
 */
jala.I18n.prototype.gettext = function(key /** [value 0][, value 1][, ...] */) {
   return this.formatMessage(this.translate(key),
                             Array.prototype.splice.call(arguments, 1));
};

/**
 * Returns a localized message for the message key passed as
 * argument. In contrast to gettext() this method
 * can handle plural forms based on the amount passed as argument.
 * If no localization is found, the appropriate message key is
 * returned. Any additional arguments passed to this function
 * will be used as replacement values during message rendering.
 * To reference these values the message can contain placeholders
 * following "{number}" notation, where <code>number</code> must
 * match the number of the additional argument (starting with zero).
 * @param {String} singularKey The singular message to localize
 * @param {String} pluralKey The plural form of the message to localize
 * @param {Number} amount The amount which is used to determine
 * whether the singular or plural form of the message should be returned.
 * @returns The translated message
 * @type String
 * @see #translate
 * @see #formatMessage
 */
jala.I18n.prototype.ngettext = function(singularKey, pluralKey, amount /** [value 0][, value 1][, ...] */) {
   return this.formatMessage(this.translate(singularKey, pluralKey, amount || 0),
                             Array.prototype.splice.call(arguments, 2));
};

/**
 * Like gettext(), but for a message in a certain context.
 * @param {String} context The context of the message
 * @param {String} key The message to localize
 * @returns The translated message
 * @type String
 * @see #gettext
 */
jala.I18n.prototype.pgettext = function(context, key /** [value 0][, value 1][, ...] */) {
   return this.formatMessage(this.translateWithContext(context, key),
                             Array.prototype.slice.call(arguments, 2));
};

/**
 * Like ngettext(), but for a message in a certain context.
 * @param {String} context The context of the message
 * @param {String} singularKey The singular message to localize
 * @param {String} pluralKey The plural form of the message to localize
 * @param {Number} amount The amount which is used to determine
 * which plural form of the message should be returned.
 * @returns The translated message
 * @type String
 * @see #ngettext
 */
jala.I18n.prototype.npgettext = function(context, singularKey, pluralKey, amount /** [value 0][, value 1][, ...] */) {
   return this.formatMessage(this.translateWithContext(context, singularKey, pluralKey, amount || 0),
                             Array.prototype.slice.call(arguments, 3));
};

/**
 * A simple proxy method which is used to mark a message string
 * for the i18n parser as to be translated.
 * @param {String} key The message that should be seen by the
 * i18n parser as to be translated.
 * @returns The message in unmodified form
 * @type String
 */
jala.I18n.prototype.markgettext = function(key) {
   return key;
};

/**
 * Reduces any whitespace in a message from a skin to single spaces, so that
 * messages can span several lines there. The message extractor does the same.
 * @param {String} text The message as written in the skin
 * @returns The message ID
 * @type String
 */
jala.I18n.normalizeMessage = function(text) {
   return String(text).replace(/\s+/g, " ");
};

/**
 * Macro version of gettext() and pgettext():
 * <code>&lt;% gettext "Hello {0}!" &lt;% user.name %&gt; %&gt;</code>
 * @param {Object} param The macro attributes. Use <code>context</code>
 * to translate the message in a certain context.
 * @param {String} key The message to localize, followed by any number
 * of replacement values
 * @returns The translated message
 * @type String
 * @see #gettext
 * @see #pgettext
 */
jala.I18n.prototype.gettext_macro = function(param, key /** [value 0][, value 1][, ...] */) {
   if (!key) {
      return;
   }
   var args = [jala.I18n.normalizeMessage(key)].concat(Array.prototype.slice.call(arguments, 2));
   if (param.context) {
      return this.pgettext.apply(this, [param.context].concat(args));
   }
   return this.gettext.apply(this, args);
};

/**
 * Macro version of ngettext() and npgettext():
 * <code>&lt;% ngettext "{0} file" "{0} files" &lt;% folder.size %&gt; %&gt;</code>
 * @param {Object} param The macro attributes. Use <code>context</code>
 * to translate the message in a certain context.
 * @param {String} singularKey The singular message to localize
 * @param {String} pluralKey The plural form of the message to localize,
 * followed by the amount and any number of further replacement values
 * @returns The translated message
 * @type String
 * @see #ngettext
 * @see #npgettext
 */
jala.I18n.prototype.ngettext_macro = function(param, singularKey, pluralKey /** , amount[, value 1][, ...] */) {
   if (!singularKey || !pluralKey) {
      return;
   }
   var args = [jala.I18n.normalizeMessage(singularKey), jala.I18n.normalizeMessage(pluralKey)]
         .concat(Array.prototype.slice.call(arguments, 3));
   if (param.context) {
      return this.npgettext.apply(this, [param.context].concat(args));
   }
   return this.ngettext.apply(this, args);
};

/**
 * Macro version of markgettext(): marks a message for extraction and returns
 * it untranslated. A plural form and a <code>context</code> attribute are
 * only relevant for the extractor.
 * @param {Object} param The macro attributes
 * @param {String} key The message
 * @returns The message
 * @type String
 * @see #markgettext
 */
jala.I18n.prototype.markgettext_macro = function(param, key /** [, pluralKey] */) {
   if (!key) {
      return;
   }
   return this.markgettext(jala.I18n.normalizeMessage(key));
};

/**
 * Returns a translated message. The following macro attributes
 * are accepted:
 * <ul>
 * <li>text: The message to translate (required)</li>
 * <li>plural: The plural form of the message</li>
 * <li>values: A list of replacement values. Use a comma to separate more
 * than one value. Each value is either interpreted as a global property
 * (if it doesn't containg a dot) or as a property name of the given macro
 * handler object (eg. "user.name"). If the value of the property is a
 * HopObject or an Array this macro uses the size() resp. length of the
 * object, otherwise the string representation of the object will be used.</li>
 * </ul>
 * @returns The translated message
 * @type String
 * @see #gettext
 * @see #ngettext
 */
jala.I18n.prototype.message_macro = function(param) {
   if (param.text) {
      var args = [param.text];
      if (param.plural) {
         args[args.length] = param.plural;
      }
      if (param.values != null) {
         var arr = param.values.split(/\s*,\s*/g);
         // convert replacement values: if the value name doesn't contain
         // a dot, look for a global property with that name, otherwise
         // for a property of the specified macro handler object.
         var propName, dotIdx, handlerName, handler;
         for (var i=0;i<arr.length;i++) {
            if ((propName = arr[i]) != null) {
               var value = null;
               if ((dotIdx = propName.indexOf(".")) > 0) {
                  var handlerName = propName.substring(0, dotIdx);
                  if (handlerName == "request") {
                     handler = req.data;
                  } else if (handlerName == "response") {
                     handler = res.data;
                  } else if (!(handler = res.handlers[handlerName])) {
                     continue;
                  }
                  propName = propName.substring(dotIdx + 1);
                  // primitive security: don't allow access to internal properties
                  // and a property named "password"
                  if (propName.charAt(0) != "_" && propName.toLowerCase() != "password") {
                     value = handler[propName];
                  }
               } else {
                  value = global[propName];
               }
               if (value != null) {
                  // if its a HopObject collection or Array, use its size/length
                  // as value
                  if (value instanceof HopObject) {
                     value = value.size();
                  } else if (value instanceof Array) {
                     value = value.length;
                  }
               }
               args[args.length] = value;
            }
         }
      }
      if (param.plural) {
         return this.ngettext.apply(this, args);
      } else {
         return this.gettext.apply(this, args);
      }
   }
   return;
};

/**
 * Default i18n class instance.
 * @type jala.I18n
 * @final
 */
jala.i18n = new jala.I18n();

/**
 * For convenience reasons the public methods and macros are
 * put into global scope too
 */
var gettext = function() {
   return jala.i18n.gettext.apply(jala.i18n, arguments);
};
var ngettext = function() {
   return jala.i18n.ngettext.apply(jala.i18n, arguments);
};
var pgettext = function() {
   return jala.i18n.pgettext.apply(jala.i18n, arguments);
};
var npgettext = function() {
   return jala.i18n.npgettext.apply(jala.i18n, arguments);
};
var markgettext = function() {
   return jala.i18n.markgettext.apply(jala.i18n, arguments);
};
