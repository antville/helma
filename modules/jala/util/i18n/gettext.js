/**
 * @fileoverview Maintains the translations of a Helma application with
 * the GNU gettext tools. Run it in the Rhino shell with Helma on the
 * class path, or use the Gradle tasks `xgettext`, `msgmerge` and `msgfmt`:
 *
 *   gettext.js extract <appDir>              collect messages into <name>.pot
 *   gettext.js merge <appDir> [languages]    merge <name>.pot into .po files
 *   gettext.js compile <appDir> [languages]  compile .po files to .mo files
 *
 * The application directory contains the directories `code`, `compat`
 * (optional) and `i18n`; its name is used as name of the template file.
 * Languages are separated by commas. By default, all languages which
 * already have a .mo file are processed.
 *
 * The address for reporting bugs in messages (`Report-Msgid-Bugs-To`) is
 * kept from the existing template, and merged from there into .po files.
 *
 * As xgettext cannot read skins, their gettext macros are converted into
 * JavaScript calls first, keeping file names and line numbers.
 */

// like Helma, hand over Java strings as JavaScript strings
Packages.org.mozilla.javascript.Context.getCurrentContext()
      .getWrapFactory().setJavaPrimitiveWrap(false);

var SOURCES = ["code", "compat"];
var KEYWORDS = ["gettext:1", "pgettext:1c,2", "ngettext:1,2", "npgettext:1c,2,3",
      "markgettext:1,1t", "markgettext:1,2c,2t"];

function fail(message) {
   java.lang.System.err.println(message);
   java.lang.System.exit(1);
}

function run(command) {
   var list = new java.util.ArrayList();
   command.forEach(function(arg) {
      list.add(arg);
   });
   var process;
   try {
      process = new java.lang.ProcessBuilder(list).inheritIO().start();
   } catch (ex) {
      fail(command[0] + " not found, please install GNU gettext " +
            "(apt install gettext, or brew install gettext)");
   }
   if (process.waitFor() !== 0) {
      fail(command[0] + " failed");
   }
}

function read(file) {
   return String(new java.lang.String(java.nio.file.Files.readAllBytes(file.toPath()), "UTF-8"));
}

function write(file, text) {
   file.getParentFile().mkdirs();
   java.nio.file.Files.write(file.toPath(), new java.lang.String(text).getBytes("UTF-8"));
}

function findFiles(dir, pattern, result) {
   var files = dir.listFiles();
   for (var i=0; files && i<files.length; i++) {
      if (files[i].isDirectory()) {
         findFiles(files[i], pattern, result);
      } else if (pattern.test(String(files[i].getName()))) {
         result.push(files[i]);
      }
   }
   return result;
}

/**
 * Returns the gettext calls and translator comments of a skin
 * as JavaScript source, each on the line of its macro.
 */
function convertSkin(source) {
   var skin = new Packages.helma.framework.core.Skin(source, null);
   var lines = source.split("\n").map(function() {
      return [];
   });

   var add = function(macro, code) {
      lines[source.substring(0, macro.start).split("\n").length - 1].push(code);
   };

   var quote = function(value) {
      // the same as jala.I18n.normalizeMessage() does at runtime
      return JSON.stringify(String(value).replace(/\s+/g, " "));
   };

   var visit = function(macro) {
      if (!macro || typeof macro === "string" || !macro.getName) {
         return;
      }
      var text = source.substring(macro.start, macro.end);
      var comment = text.match(/^<%\s*\/\/\s*(l10n:[\s\S]*?)%>$/);
      if (comment) {
         add(macro, "/* " + comment[1].trim() + " */");
         return;
      }
      var name = String(macro.getName());
      var named = macro.getNamedParams();
      var positional = macro.getPositionalParams();
      var args = [];
      for (var i=0; positional && i<positional.size(); i++) {
         args.push(positional.get(i));
      }
      var param = function(key) {
         var value = named && named.get(key);
         return typeof value === "string" ? value : null;
      };
      var context = param("context");
      var singular = name === "message" ? param("text") : args[0];
      var plural = name === "message" ? param("plural") :
            /^(ngettext|markgettext)$/.test(name) ? args[1] : null;
      if (/^(gettext|markgettext|ngettext|message)$/.test(name) && typeof singular === "string") {
         var params = [quote(singular)];
         var func = "gettext";
         if (typeof plural === "string") {
            params.push(quote(plural));
            func = "ngettext";
         }
         if (context) {
            params.unshift(quote(context));
            func = func === "gettext" ? "pgettext" : "npgettext";
         }
         add(macro, func + "(" + params.join(", ") + ");");
      }
      args.forEach(visit);
      if (named) {
         for (var it = named.values().iterator(); it.hasNext();) {
            visit(it.next());
         }
      }
   };

   var visitSkin = function(skin) {
      var macros = skin.getMacros();
      for (var i=0; i<macros.length; i++) {
         visit(macros[i]);
      }
   };

   if (skin.hasMainskin()) {
      visitSkin(skin);
   }
   var names = skin.getSubskinNames();
   for (var i=0; i<names.length; i++) {
      visitSkin(skin.getSubskin(names[i]));
   }
   return lines.map(function(line) {
      return line.join(" ");
   }).join("\n");
}

/**
 * Removes the tag from translator comments, and flags messages with
 * placeholders as Java format strings, so that msgfmt can check them.
 * xgettext cannot do this for JavaScript sources.
 */
function adjustTemplate(text) {
   return text.replace(/^#\. l10n:\s*/gm, "#. ").split("\n\n").map(function(block) {
      var start = block.search(/^(msgctxt|msgid) /m);
      if (start < 0 || !/\{\d/.test(block.substring(start))) {
         return block;
      }
      return block.substring(0, start) + "#, java-format\n" + block.substring(start);
   }).join("\n\n");
}

function extract(appDir, template) {
   var stubs = java.nio.file.Files.createTempDirectory("gettext").toFile();
   var sources = SOURCES.map(function(name) {
      return new java.io.File(appDir, name);
   }).filter(function(dir) {
      return dir.isDirectory();
   });
   if (sources.length < 1) {
      fail("No source directory found in " + appDir);
   }
   // paths in the template are relative to the first source directory
   var base = sources[0].toPath();
   var stubBase = new java.io.File(stubs, sources[0].getName());
   stubBase.mkdirs();

   var paths = [];
   sources.forEach(function(dir) {
      findFiles(dir, /\.(js|hac|skin)$/, []).forEach(function(file) {
         var path = String(base.relativize(file.toPath()));
         if (/\.skin$/.test(path)) {
            var stub = new java.io.File(stubs, String(appDir.toPath().relativize(file.toPath())));
            write(stub, convertSkin(read(file)));
         }
         paths.push(path);
      });
   });
   var address = template.exists() &&
         read(template).match(/^"Report-Msgid-Bugs-To: (.*)\\n"$/m);
   var list = new java.io.File(stubs, "files.txt");
   write(list, paths.sort().join("\n") + "\n");

   run(["xgettext", "--language=JavaScript", "--from-code=UTF-8", "--add-comments=l10n:",
         "--sort-output", "--package-name=" + appDir.getName(),
         "--msgid-bugs-address=" + (address ? address[1] : ""),
         // converted skins take precedence over the original ones
         "--directory=" + stubBase.getPath(), "--directory=" + sources[0].getPath(),
         "--files-from=" + list.getPath(), "--output=" + template.getPath(), "--keyword"]
         .concat(KEYWORDS.map(function(keyword) {
            return "--keyword=" + keyword;
         })));
   write(template, adjustTemplate(read(template)));

   findFiles(stubs, /./, []).forEach(function(file) {
      file["delete"]();
   });
}

function getLanguages(dir, argument) {
   if (argument) {
      return String(argument).split(",");
   }
   return findFiles(dir, /\.mo$/, []).map(function(file) {
      return String(file.getName()).slice(0, -3);
   }).sort();
}

function main(command, path, languages) {
   if (!command || !path) {
      fail("Usage: gettext.js extract|merge|compile <appDir> [languages]");
   }
   var appDir = new java.io.File(path).getCanonicalFile();
   var i18nDir = new java.io.File(appDir, "i18n");
   var template = new java.io.File(i18nDir, appDir.getName() + ".pot");
   var po = function(language) {
      return new java.io.File(i18nDir, language + ".po").getPath();
   };

   if (command === "extract") {
      extract(appDir, template);
   } else if (command === "merge") {
      getLanguages(i18nDir, languages).forEach(function(language) {
         run(["msgmerge", "--update", "--backup=none", po(language), template.getPath()]);
      });
   } else if (command === "compile") {
      getLanguages(i18nDir, languages).forEach(function(language) {
         var mo = new java.io.File(i18nDir, language + ".mo").getPath();
         run(["msgfmt", "--check", "--output-file=" + mo, po(language)]);
      });
   } else {
      fail("Unknown command: " + command);
   }
}

main(arguments[0], arguments[1], arguments[2]);
