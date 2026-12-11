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
 * Prefix all test-functions with "test"
 */

var oldMessages, oldLocaleGetter;

/**
 * Called before running each test
 */
var setup = function() {
   // save the current message bundle and locale getter
   // before setting up the ones for this test
   oldMessages = jala.i18n.getMessages();
   oldLocaleGetter = jala.i18n.getLocaleGetter();
   // messages with a context are prefixed with the context and "\u0004",
   // plural forms are an array, as in compiled gettext catalogs
   jala.i18n.setMessages({
      "de": {
         "Hello, World!": "Hallo, Welt!",
         "This is {0}.": "Das ist {0}.",
         "You’ve got one new mail.": ["Du hast eine neue E-Mail.", "Du hast {0} neue E-Mails."],
         "Login": "Anmeldung",
         "verb\u0004Login": "Anmelden",
         "byline\u0004Posted by {0}": "Von {0}",
         "folder\u0004{0} file": ["{0} Datei im Ordner", "{0} Dateien im Ordner"]
      }
   });
   // forget the catalogs cached by earlier lookups
   jala.I18n.catalogs = null;
   // assign a method for retrieving the locale for translation
   jala.i18n.setLocaleGetter(function() {
      return res.meta.locale;
   });
   res.meta.locale = java.util.Locale.forLanguageTag("de");
   return;
};

/**
 * Called after each test, regardless whether it succeeded or failed.
 */
var cleanup = function() {
   jala.i18n.setMessages(oldMessages);
   jala.i18n.setLocaleGetter(oldLocaleGetter);
   jala.I18n.catalogs = null;
   return;
};

/**
 * Tests for formatMessage
 */
var testFormatMessage = function() {
   var msg = "Es ist jetzt {0,date,EEEE, dd. MMMM yyyy, HH:mm} Uhr.";
   var args = [new Date(2007, 1, 8, 17, 58)];
   var result = jala.i18n.formatMessage(msg, args);
   var expected = "Es ist jetzt Donnerstag, 08. Februar 2007, 17:58 Uhr.";
   assertEqual(expected, result);
   return;
};

/**
 * A message which cannot be formatted is returned unchanged
 */
var testInvalidFormat = function() {
   assertEqual("{3 days ago}", gettext("{3 days ago}"));
   return;
};

/**
 * Tests for gettext()
 */
var testGettext = function() {
   assertEqual("Hallo, Welt!", gettext("Hello, World!"));
   // test not found message key
   assertEqual("Hello You!", gettext("Hello You!"));
   // test gettext with additional replacement value
   assertEqual("Das ist Jala I18n.", gettext("This is {0}.", "Jala I18n"));
   return;
};

/**
 * Tests for ngettext()
 */
var testNgettext = function() {
   var singular = "You’ve got one new mail.";
   var plural = "You’ve got {0} new mails.";
   assertEqual("Du hast 0 neue E-Mails.", ngettext(singular, plural, 0));
   assertEqual("Du hast eine neue E-Mail.", ngettext(singular, plural, 1));
   assertEqual("Du hast 23 neue E-Mails.", ngettext(singular, plural, 23));
   // untranslated
   assertEqual("1 vote", ngettext("{0} vote", "{0} votes", 1));
   assertEqual("2 votes", ngettext("{0} vote", "{0} votes", 2));
   return;
};

/**
 * Tests for pgettext()
 */
var testPgettext = function() {
   assertEqual("Anmeldung", gettext("Login"));
   assertEqual("Anmelden", pgettext("verb", "Login"));
   assertEqual("Von tobi", pgettext("byline", "Posted by {0}", "tobi"));
   // the context must never show up in untranslated messages
   assertEqual("Logout", pgettext("verb", "Logout"));
   return;
};

/**
 * Tests for npgettext()
 */
var testNpgettext = function() {
   assertEqual("1 Datei im Ordner", npgettext("folder", "{0} file", "{0} files", 1));
   assertEqual("2 Dateien im Ordner", npgettext("folder", "{0} file", "{0} files", 2));
   assertEqual("2 files", npgettext("disk", "{0} file", "{0} files", 2));
   return;
};

/**
 * Apostrophes must survive formatting
 */
var testApostrophe = function() {
   assertEqual("You can't", gettext("You can't"));
   assertEqual("tobi's site", gettext("{0}'s site", "tobi"));
   return;
};

/**
 * A locale without a catalog of its own falls back to its language,
 * and further to the message itself
 */
var testLocaleFallback = function() {
   res.meta.locale = java.util.Locale.forLanguageTag("de-AT");
   assertEqual("Hallo, Welt!", gettext("Hello, World!"));
   res.meta.locale = java.util.Locale.forLanguageTag("fr");
   assertEqual("Hello, World!", gettext("Hello, World!"));
   return;
};

/**
 * The plural form is chosen by the rule in the catalog header
 */
var testPluralForms = function() {
   jala.i18n.setMessages({
      "pl": {
         "": "Plural-Forms: nplurals=3; plural=(n==1 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);\n",
         "{0} file": ["{0} plik", "{0} pliki", "{0} plików"]
      }
   });
   res.meta.locale = java.util.Locale.forLanguageTag("pl");
   assertEqual("1 plik", ngettext("{0} file", "{0} files", 1));
   assertEqual("2 pliki", ngettext("{0} file", "{0} files", 2));
   assertEqual("5 plików", ngettext("{0} file", "{0} files", 5));
   assertEqual("22 pliki", ngettext("{0} file", "{0} files", 22));
   return;
};

/**
 * Catalogs generated by PoParser.js still work
 */
var testPoParserCatalog = function() {
   jala.i18n.setMessages({
      "de": {
         "{0} file": "{0} Datei",
         "{0} files": "{0} Dateien",
         "Login // verb": "Anmelden"
      }
   });
   assertEqual("1 Datei", ngettext("{0} file", "{0} files", 1));
   assertEqual("2 Dateien", ngettext("{0} file", "{0} files", 2));
   assertEqual("Anmelden", pgettext("verb", "Login"));
   return;
};

/**
 * Java renames some language codes, e.g. "iw" to "he"
 */
var testLegacyLanguageCode = function() {
   jala.i18n.setMessages({"iw": {"Hello, World!": "שלום"}});
   res.meta.locale = java.util.Locale.forLanguageTag("iw");
   assertEqual("שלום", gettext("Hello, World!"));
   return;
};

/**
 * Tests for reading a catalog compiled with
 * msgfmt --output-file=I18n.test.mo I18n.test.po
 */
var testReadMoFile = function() {
   var file = jala.Test.getTestFile("I18n.test.mo");
   var catalog = jala.I18n.readMoFile(file.getAbsolutePath());
   jala.i18n.setMessages({"de": catalog});
   assertEqual("Hallo, Welt!", gettext("Hello, World!"));
   assertEqual("Anmelden", pgettext("verb", "Login"));
   assertEqual("1 Datei", ngettext("{0} file", "{0} files", 1));
   assertEqual("2 Dateien", ngettext("{0} file", "{0} files", 2));
   assertEqual("2 Dateien im Ordner", npgettext("folder", "{0} file", "{0} files", 2));
   return;
};

/**
 * Test the gettext macro, with and without context
 */
var testGettextMacro = function() {
   assertEqual("Hallo, Welt!", jala.i18n.gettext_macro({}, "Hello,\n      World!"));
   assertEqual("Anmelden", jala.i18n.gettext_macro({context: "verb"}, "Login"));
   assertEqual("Von tobi", jala.i18n.gettext_macro({context: "byline"}, "Posted by {0}", "tobi"));
   assertUndefined(jala.i18n.gettext_macro({}));
   return;
};

/**
 * Test the ngettext macro, with and without context
 */
var testNgettextMacro = function() {
   var singular = "You’ve got one new mail.";
   var plural = "You’ve got {0} new mails.";
   assertEqual("Du hast 2 neue E-Mails.", jala.i18n.ngettext_macro({}, singular, plural, 2));
   assertEqual("2 Dateien im Ordner",
         jala.i18n.ngettext_macro({context: "folder"}, "{0} file", "{0}\n   files", 2));
   assertUndefined(jala.i18n.ngettext_macro({}, singular));
   return;
};

/**
 * Test the markgettext macro
 */
var testMarkgettextMacro = function() {
   assertEqual("Hello, World!", jala.i18n.markgettext_macro({}, "Hello,\n   World!"));
   assertEqual("Login", jala.i18n.markgettext_macro({context: "verb"}, "Login"));
   assertUndefined(jala.i18n.markgettext_macro({}));
   return;
};

/**
 * Tests for the message macro. The method is called directly, as
 * applications need not provide it as global macro.
 */
var testMessageMacro = function() {
   var macro = function(param) {
      return jala.i18n.message_macro(param);
   };
   var singular = "You’ve got one new mail.";
   var plural = "You’ve got {0} new mails.";
   assertEqual("Du hast eine neue E-Mail.", macro({text: singular}));

   res.handlers.testHandler = {value: 0};
   // value replacement using testHandler
   assertEqual("You’ve got 0 new mails.",
         macro({text: plural, values: "testHandler.value"}));
   // plural including replacement using testHandler
   res.handlers.testHandler.value = 23;
   assertEqual("Du hast 23 neue E-Mails.",
         macro({text: singular, plural: plural, values: "testHandler.value"}));
   return;
};
