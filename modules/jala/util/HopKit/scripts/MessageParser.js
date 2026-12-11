// Jala Project [http://opensvn.csie.org/traccgi/jala]
//
// Copyright 2004 ORF Online und Teletext GmbH.
//
// Licensed under the Apache License, Version 2.0 (the ``License'');
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//   http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an ``AS IS'' BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

/**
 * @fileoverview
 * MessageParser script that extracts all gettext message macros
 * out of skin files and all calls of gettext functions
 * (that is "gettext", "ngettext" and "_") out of function
 * files and directly generates a .pot file from it.
 * If an argument "-o" is given and it is followed by
 * a path to a file, the output is written to this file.
 * Any other argument is interpreted as directory or file
 * that should be parsed.
 */


/**
 * @constructor
 */
var Message = function(id, pluralId) {
  this.id = id && String(id);
  this.pluralId = pluralId && String(pluralId);
  this.locations = [];
  this.comments = [];
  return this;
};

/**
 * Static method that constructs a message key by
 * which a message can be identified in the messages map.
 * @param {String} id The message Id
 * @param {String} pluralId The plural message Id
 * @returns The generated message key
 * @type String
 */
Message.getKey = function(id, pluralId) {
  if (id && pluralId) {
    return id + pluralId;
  } else {
    return id;
  }
};

/**
 * Encloses the string passed as argument in quotes
 * and wraps the string if it is longer than 80 characters.
 * @param {String} str The string to format
 * @param {Boolean} wrap If true the message string will be splitted in
 * parts where each one is max. 80 characters long
 * @returns The formatted string.
 * @type String
 */
Message.formatId = function(str, wrap) {
  var escapeQuotes = function(s) {
    return s.replace(/(^|[^\\])"/g, '$1\\"');
  };

  var len = 80;
  var buf = new java.lang.StringBuffer();
  if (wrap == true && str.length > len) {
    buf.append('""\n');
    var offset = 0;
    while (offset < str.length) {
      buf.append('"');
      buf.append(escapeQuotes(str.substring(offset, offset += len)));
      buf.append('"');
      buf.append("\n");
    }
    return buf.toString();
  } else {
    buf.append('"');
    buf.append(escapeQuotes(str));
    buf.append('"\n');
  }
  return buf.toString();
};

/**
 * Adds a new location to this Message instance.
 * @param {String} filePath The path to the file this message
 * is located in.
 * @param {Number} lineNum The line number at which this message
 * was found at
 */
Message.prototype.addLocation = function(filePath, lineNum) {
  const basePath = java.nio.file.Paths.get(java.io.File(app.dir).getCanonicalPath());
  const locationPath = java.nio.file.Paths.get(filePath);
  const relativePath = basePath.relativize(locationPath);
  this.locations.push(relativePath + ":" + lineNum);
};

/**
 * Writes this Message instance as .po compatible string to
 * the StringBuffer passed as argument.
 * @param {java.lang.StringBuffer} buf The StringBuffer instance
 * to write into
 */
Message.prototype.write = function(buf) {
  for (var i=0;i<this.comments.length;i++) {
    buf.append("#. ");
    buf.append(this.comments[i]);
    buf.append("\n");
  }
  for (var i=0;i<this.locations.length;i++) {
    buf.append("#: ");
    buf.append(this.locations[i]);
    buf.append("\n");
  }
  if (this.id.indexOf("{") > -1
     || (this.pluralId != null && this.pluralId.indexOf("{") > -1)) {
    buf.append("#, java-format\n");
  }
  buf.append('msgid ');
  buf.append(Message.formatId(this.id));
  if (this.pluralId != null) {
    buf.append('msgid_plural ');
    buf.append(Message.formatId(this.pluralId));
    buf.append('msgstr[0] ""\nmsgstr[1] ""\n')
  } else {
    buf.append('msgstr ""\n')
  }
  buf.append("\n");
  return;
};

/**
 * @constructor
 */
var MessageParser = function() {
  this.messages = {};
  return this;
};

/**
 * Object containing the accepted function names, currently
 * supported are "gettext", "ngettext" and "_". This is used
 * as a lookup map during function file parsing.
 * @type Object
 */
MessageParser.FUNCTION_NAMES = {
  "_": true,
  "gettext": true,
  "ngettext": true,
  "markgettext": true,
  "cgettext": true
};

/**
 * The name of the gettext macro
 * @type String
 */
MessageParser.MACRO_NAME = "message";

/**
 * The name of the macro attribute that will be interpreted
 * as gettext attribute.
 * @type String
 */
MessageParser.ATTRIBUTE_NAME = MessageParser.MACRO_NAME;

/**
 * A regular expression for parsing macros in a skin. The result
 * of this regular expression contains:
 * result[1] = macro handler name (can be empty for global macros)
 * result[2] = macro name
 * result[3] = the macro's attributes
 * @type RegExp
 */
MessageParser.REGEX_MACRO = /<%\s*(?:([\w]+)\.)?([\w]+)\s+([^%]+?)\s*%>/gm;

/**
 * A regular expression for parsing the attributes of a macro. The result
 * of this regular expression contains:
 * result[1] = attribute name
 * result[2] = attribute value
 * @type RegExp
 */
MessageParser.REGEX_PARAM = /([\w]*)\s*=\s*["'](.*?)["']\s*(?=\w+=|$)/gm;

/**
 * The prefix of comments which are meant for translators. Such comments
 * are added to the message following them. In skins they are written as
 * <% // l10n: … %>, in function files as // l10n: … or
 * as block comment.
 * @type String
 */
MessageParser.COMMENT_TAG = "l10n:";

/**
 * Adds each translator comment to the first message following it,
 * provided that the message starts at most one line after the comment.
 * @param {Object[]} comments The comments as objects with the properties
 * text (Array of lines), after (the position where the comment ends) and
 * endLine (the line number where the comment ends)
 * @param {Object[]} found The occurrences of messages as objects with the
 * properties message, position and line
 */
MessageParser.addComments = function(comments, found) {
  found.sort(function(a, b) {
    return a.position - b.position;
  });
  for (let comment of comments) {
    let next = found.find(function(item) {
      return item.position >= comment.after;
    });
    if (!next || next.line > comment.endLine + 1) {
      continue;
    }
    for (let line of comment.text) {
      if (line && next.message.comments.indexOf(line) < 0) {
        next.message.comments.push(line);
      }
    }
  }
  return;
};

/**
 * Extracts the translator comments from the source of a function file.
 * @param {String} source The source code
 * @returns The comments as expected by MessageParser.addComments()
 * @type Object[]
 */
MessageParser.getScriptComments = function(source) {
  var start = new RegExp("(//|/\\*+|^\\s*\\*)\\s*" + MessageParser.COMMENT_TAG + "(.*)$");
  var lines = source.split(/\r\n|\r|\n/);
  var comments = [];
  for (let i=0; i<lines.length; i+=1) {
    let match = lines[i].match(start);
    if (!match) {
      continue;
    }
    let isBlock = match[1] !== "//";
    let text = [match[2]];
    if (isBlock) {
      while (text[text.length - 1].indexOf("*/") < 0 && i < lines.length - 1) {
        text.push(lines[i += 1].replace(/^\s*\*(?!\/)/, ""));
      }
      text[text.length - 1] = text[text.length - 1].split("*/")[0];
    } else {
      while (i < lines.length - 1 && /^\s*\/\//.test(lines[i + 1])) {
        text.push(lines[i += 1].replace(/^\s*\/\//, ""));
      }
    }
    let endLine = i + 1;
    comments.push({
      text: text.map(function(line) {
        return line.trim();
      }),
      endLine: endLine,
      after: MessageParser.getScriptPosition(endLine + 1, 0)
    });
  }
  return comments;
};

/**
 * Returns a sortable position of a message within a function file.
 * @param {Number} line The line number
 * @param {Number} index The index of the function call within the file
 * @returns The position
 * @type Number
 */
MessageParser.getScriptPosition = function(line, index) {
  return line * 1000000 + index;
};

/**
 * Calculates the line number in the string passed as argument
 * at which the specified index position is located.
 * @param {String} str The source string
 * @param {Number} idx The index position to get the line number for.
 * @returns The line number of the index position in the source string.
 * @type Number
 */
MessageParser.getLineNum = function(str, idx) {
  return str.substring(0, idx).split(/.*(?:\r\n|\n\r|\r|\n)/).length;
};

/**
 * Parses the file passed as argument. If the file
 * is a directory, this method recurses down the directory
 * tree and parses all skin and function files.
 * @param {java.io.File} file The file or directory to start at.
 * @param {String} encoding The encoding to use
 */
MessageParser.prototype.parse = function(file, encoding) {
  if (file.isDirectory()) {
    var list = file.list();
    for (var i=0;i<list.length;i++) {
      this.parse(new java.io.File(file, list[i]), encoding);
    }
  } else {
    var fName, dotIdx;
    fName = file.getName();
    if ((dotIdx = fName.lastIndexOf(".")) > -1) {
      switch (String(fName.substring(dotIdx+1))) {
        case "skin":
          print("Parsing skin file " + file.getCanonicalPath() + "...");
          this.parseSkinFile(file, encoding);
          break;
        case "hac":
        case "js":
          print("Parsing function file " + file.getCanonicalPath() + "...");
          this.parseFunctionFile(file, encoding);
          break;
        default:
          break;
      }
    }
  }
  return;
};

/** @ignore */
MessageParser.prototype.toString = function() {
  return "[Jala Message Parser]";
};

/**
 * Parses a .js file and creates Message instances for all
 * calls of "gettext", "ngettext", "markgettext" and "_".
 * @param {java.io.File} file The function file to parse
 * @param {String} encoding The encoding to use
 */
MessageParser.prototype.parseFunctionFile = function(file, encoding) {
  var fis = new java.io.FileInputStream(file);
  var isr = new java.io.InputStreamReader(fis, encoding || "UTF-8");
  var reader = new java.io.BufferedReader(isr);
  var tokenizer = new java.io.StreamTokenizer(reader);
  var messages = [], stack = [], found = [];
  var c, callCount = 0;
  while ((c = tokenizer.nextToken()) != java.io.StreamTokenizer.TT_EOF) {
    switch (c) {
      case java.io.StreamTokenizer.TT_WORD:
        if (MessageParser.FUNCTION_NAMES[tokenizer.sval] == true) {
          stack.push({name: tokenizer.sval, lineNr: tokenizer.lineno(), index: callCount++});
        } else if (stack.length > 0) {
          // it's something else than a string argument inside a gettext method call
          // so finalize the argument parsing here as we aren't interested in that
          messages.push(stack.pop());
        }
        break;
      case java.io.StreamTokenizer.TT_NUMBER:
        break;
      default:
        if (stack.length > 0) {
          if ("\u0028".charCodeAt(0) == c) {
            // start of arguments (an opening bracket)
            stack[stack.length-1].args = [];
          } else if ("\u0029".charCodeAt(0) == c) {
            // end of arguments (a closing bracket)
            messages.push(stack.pop());
          } else if ("\u0022".charCodeAt(0) == c || "\u0027".charCodeAt(0) == c) {
            // a quoted string argument
            stack[stack.length-1].args.push(tokenizer.sval);
          }
        }
        break;
    }
  }
  if (messages.length > 0) {
    var msgParam, key, msg;
    for (var i=0;i<messages.length;i++) {
      msgParam = messages[i];
      if (msgParam.args && msgParam.args.length > 0) {
        if (msgParam.name === "cgettext" || msgParam.name === "markgettext") {
          msgParam.args[0] = cgettext.getKey(msgParam.args[0], msgParam.args[1]);
          delete msgParam.args[1];
        }
        key = Message.getKey(msgParam.args[0]);
        if (!(msg = this.messages[key])) {
          this.messages[key] = msg = new Message(msgParam.args[0], msgParam.args[1]);
        }
        if (!msg.pluralId && msgParam.args.length > 1) {
          msg.pluralId = msgParam.args[1];
        }
        msg.addLocation(file.getCanonicalPath(), msgParam.lineNr);
        found.push({
          message: msg,
          line: msgParam.lineNr,
          position: MessageParser.getScriptPosition(msgParam.lineNr, msgParam.index)
        });
      }
    }
  }
  var source = readFile(file.getAbsolutePath(), encoding || "UTF-8");
  MessageParser.addComments(MessageParser.getScriptComments(source), found);
  fis.close();
  isr.close();
  reader.close();
  return;
};

/**
 * Parses a skin file and creates Message instances for
 * all macros which name is either "message" or
 * that have attributes named "message" and optional
 * "plural"
 * @param {java.io.File} file The skin file to parse
 * @param {String} encoding The encoding to use
 */
MessageParser.prototype.parseSkinFile = function(file, encoding) {
  var self = this;
  var source = readFile(file.getAbsolutePath(), encoding || "UTF-8");
  var comments = [], found = [];
  var commentPattern = new RegExp("^<%\\s*//\\s*" + MessageParser.COMMENT_TAG + "([\\s\\S]*?)%>$");

  var checkNestedMacros = function(iterator) {
    var macros = [];
    while (iterator.hasNext()) {
      macro = iterator.next();
      if (macro && macro.constructor !== String) {
        macros.push(macro);
      }
    }
    processMacros(macros);
  }

  var processMacros = function(macros) {
    var re = gettext_macro.REGEX;
    var id, pluralId, name, args, param, key, msg;
    for (let macro of macros) {
      id = pluralId = null;
      name = macro.getName();
      let comment = String(source).substring(macro.start, macro.end).match(commentPattern);
      if (comment) {
        comments.push({
          text: comment[1].trim().split(/\s*(?:\r\n|\r|\n)\s*/),
          after: macro.end,
          endLine: MessageParser.getLineNum(source, macro.end)
        });
        continue;
      }
      param = macro.getNamedParams();
      if (param) {
        checkNestedMacros(param.values().iterator());
        if (name === MessageParser.MACRO_NAME) {
          id = param.get("text");
          pluralId = param.get("plural");
        } else if (param.containsKey("message") === MessageParser.ATTRIBUTE_NAME) {
          id = param.get("message");
          pluralId = param.get("plural");
        }
      }
      args = macro.getPositionalParams();
      if (args) {
        checkNestedMacros(args.iterator());
        if (name === "gettext" || name === "markgettext") {
          id = cgettext.getKey(args.get(0), param && param.get("context"));
        } else if (name === "ngettext") {
          id = args.get(0);
          pluralId = args.get(1);
        }
      }
      if (id != null) {
        if (id.constructor !== String) {
          continue;
        }
        // create new Message instance or update the existing one
        id = id.replace(re, String.SPACE);
        pluralId && (pluralId = pluralId.replace(re, String.SPACE));
        key = Message.getKey(id);
        if (!(msg = self.messages[key])) {
          self.messages[key] = msg = new Message(id, pluralId, file.getCanonicalPath());
        }
        let line = MessageParser.getLineNum(source, macro.start);
        msg.addLocation(file.getCanonicalPath(), line);
        found.push({message: msg, line: line, position: macro.start});
      }
    }
  }

  var skin = createSkin(source);
  if (skin.hasMainskin()) {
    processMacros(skin.getMacros());
  }
  for (let name of skin.getSubskinNames()) {
    var subskin = skin.getSubskin(name);
    processMacros(subskin.getMacros());
  }
  MessageParser.addComments(comments, found);
  return;
}

/**
 * Prints a standard Header of a .po file
 * FIXME: Allow custom header (template?)
 * FIXME: why the hell is Plural-Forms ignored in poEdit?
 * @see http://drupal.org/node/17564
 */
MessageParser.prototype.getPotString = function() {
  var date = new Date;
  var buf = new java.lang.StringBuffer();
  buf.append('#\n');
  buf.append('# The Antville Project\n');
  buf.append('# http://code.google.com/p/antville\n');
  buf.append('#\n');
  buf.append('# Copyright 2001-' + date.getFullYear() + ' by the Workers of Antville.\n');
  buf.append('#\n');
  buf.append("# Licensed under the Apache License, Version 2.0 (the ``License''\n");
  buf.append('# you may not use this file except in compliance with the License.\n');
  buf.append('# You may obtain a copy of the License at\n');
  buf.append('#\n');
  buf.append('#   http://www.apache.org/licenses/LICENSE-2.0\n');
  buf.append('#\n');
  buf.append('# Unless required by applicable law or agreed to in writing, software\n');
  buf.append("# distributed under the License is distributed on an ``AS IS'' BASIS,\n");
  buf.append('# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.\n');
  buf.append('# See the License for the specific language governing permissions and\n');
  buf.append('# limitations under the License.\n');
  buf.append('#\n\n');
  buf.append('#, fuzzy\n');
  buf.append('msgid ""\n');
  buf.append('msgstr ""\n');
  buf.append('"Project-Id-Version: Antville-' + Root.VERSION + '\\n"\n');
  buf.append('"Report-Msgid-Bugs-To: mail@antville.org\\n"\n');
  var sdf = new java.text.SimpleDateFormat("yyyy-MM-dd HH:mmZ");
  buf.append('"POT-Creation-Date: ' + sdf.format(new java.util.Date()) + '\\n"\n');
  buf.append('"PO-Revision-Date: ' + sdf.format(new java.util.Date()) + '\\n"\n');
  //buf.append('"Last-Translator: FULL NAME <EMAIL@ADDRESS>\\n"\n');
  buf.append('"Language-Team: The Antville People <mail@antville.org>\\n"\n');
  buf.append('"MIME-Version: 1.0\\n"\n');
  buf.append('"Content-Type: text/plain; charset=utf-8\\n"\n');
  buf.append('"Content-Transfer-Encoding: 8bit\\n"\n');
  buf.append('"Plural-Forms: nplurals=2; plural=(n != 1);\\n"\n');
  buf.append('\n');

  // sort all messages by their singular key
  var keys = [];
  for (var i in this.messages) {
    keys[keys.length] = this.messages[i].id;
  }
  keys.sort();
  // add all the messages
  for (var i=0;i<keys.length;i++) {
    this.messages[keys[i]].write(buf);
  }
  return new java.lang.String(buf);
};

/**
 * Write the parsed contents into the file passed as argument.
 * @param {java.io.File} file The file to write to
 */
MessageParser.prototype.writeToFile = function(file) {
  var writer = new java.io.FileWriter(file);
  writer.write(new java.lang.String(this.getPotString().getBytes("UTF-8")));
  writer.close();
  return;
};

/**
 * Main script body
 */
var toParse = [];
var arg, outFile, file, fileEncoding;

for (var i=0;i<arguments.length;i++) {
  arg = arguments[i];
  if (arg.indexOf("-o") === 0 && i < arguments.length -1) {
    outFile = new java.io.File(arguments[i += 1]);
  } else if (arg.indexOf("-e") === 0 && i < arguments.length -1) {
    fileEncoding = arguments[i += 1];
  } else {
    // add argument to list of files and directories to parse
    toParse.push(new java.io.File(arg));
  }
}

// start parsing
var parser = new MessageParser();
for (var i=0;i<toParse.length;i++) {
  parser.parse(toParse[i], fileEncoding);
}
if (outFile != null) {
  parser.writeToFile(outFile);
} else {
  print(parser.getPotString());
}
