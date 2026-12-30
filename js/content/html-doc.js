
var readAloudDoc = new function() {
  var self = this;

  this.ignoreTags = "read-aloud-reader, select, textarea, button, label, audio, video, dialog, embed, menu, nav, noframes, noscript, object, script, style, svg, aside, footer, #footer, .no-read-aloud, [aria-hidden=true]";

  this.getCurrentIndex = function() {
    return 0;
  }

  this.getTexts = async function(index) {
    if (index == 0) {
      const math = await getMath()
      try {
        if (math) math.show()
        return parse()
      }
      finally {
        if (math) math.hide()
      }
    }
    else return null;
  }

  this.getSelectedText = async function() {
    const math = await getMath()
    try {
      if (math) math.show()
      return window.getSelection().toString().trim()
    }
    finally {
      if (math) math.hide()
    }
  }



  function parse() {
    //find blocks containing text
    var start = new Date();
    var textBlocks = findTextBlocks(50);
    var countChars = textBlocks.reduce(function(sum, elem) {return sum + getInnerText(elem).length}, 0);
    console.log("Found", textBlocks.length, "blocks", countChars, "chars in", new Date()-start, "ms");

    if (countChars < 1000) {
      textBlocks = findTextBlocks(3);
      var texts = textBlocks.map(getInnerText);
      console.log("Using lower threshold, found", textBlocks.length, "blocks", texts.join("").length, "chars");

      //trim the head and the tail
      var head, tail;
      var dist = new Gaussian();
      for (var i=0; i<texts.length && !head; i++) {
        if (i >= 3 && dist.isOutlier(texts[i].length)) head = i;
        else dist.add(texts[i].length);
      }
      dist = new Gaussian();
      for (var i=texts.length-1; i>=0 && !tail; i--) {
        if (i < texts.length-3 && dist.isOutlier(texts[i].length)) tail = i+1;
        else dist.add(texts[i].length);
      }
      if (head||tail) {
        textBlocks = textBlocks.slice(head||0, tail);
        console.log("Trimmed", head, tail);
      }
    }
    else textBlocks = addShortLines(textBlocks);

    //mark the elements to be read
    var toRead = [];
    for (var i=0; i<textBlocks.length; i++) {
      toRead.push.apply(toRead, findHeadingsFor(textBlocks[i], textBlocks[i-1]));
      toRead.push(textBlocks[i]);
    }
    $(toRead).addClass("read-aloud");   //for debugging only

    //extract texts
    return toRead.flatMap(getTexts).filter(isNotEmpty);
  }

  function findTextBlocks(threshold) {
    var skipTags = "h1, h2, h3, h4, h5, h6, p, a[href], " + self.ignoreTags;
    var isTextNode = function(node) {
      return node.nodeType == 3 && node.nodeValue.trim().length >= 3;
    };
    var isParagraph = function(node) {
      return node.nodeType == 1 && $(node).is("p:visible") && getInnerText(node).length >= threshold;
    };
    var hasTextNodes = function(elem) {
      return someChildNodes(elem, isTextNode) && getInnerText(elem).length >= threshold;
    };
    var hasParagraphs = function(elem) {
      return someChildNodes(elem, isParagraph);
    };
    var containsTextBlocks = function(elem) {
      var childElems = $(elem).children(":not(" + skipTags + ")").get();
      return childElems.some(hasTextNodes) || childElems.some(hasParagraphs) || childElems.some(containsTextBlocks);
    };
    var addBlock = function(elem, multi) {
      if (multi) $(elem).data("read-aloud-multi-block", true);
      textBlocks.push(elem);
    };
    var walk = function() {
      if ($(this).is("frame, iframe")) try {walk.call(this.contentDocument.body)} catch(err) {}
      else if ($(this).is("dl")) addBlock(this);
      else if ($(this).is("ol, ul")) {
        var items = $(this).children().get();
        if (items.some(hasTextNodes)) addBlock(this);
        else if (items.some(hasParagraphs)) addBlock(this, true);
        else if (items.some(containsTextBlocks)) addBlock(this, true);
      }
      else if ($(this).is("tbody")) {
        var rows = $(this).children();
        if (rows.length > 3 || rows.eq(0).children().length > 3) {
          if (rows.get().some(containsTextBlocks)) addBlock(this, true);
        }
        else rows.each(walk);
      }
      else {
        if (hasTextNodes(this)) addBlock(this);
        else if (hasParagraphs(this)) addBlock(this, true);
        else $(this).add(this.shadowRoot).children(":not(" + skipTags + ")").each(walk);
      }
    };
    var textBlocks = [];
    walk.call(document.body);
    return textBlocks.filter(isOnPage);
  }

  function isOnPage(elem) {
    return $(elem).is(":visible") && $(elem).offset().left >= 0;
  }

  //If one <p> is long enough, all the ones next to it are read, however short. Do the same if each paragraph is in its
  //own <div>: read the short lines next to them that have the same tag and classes.
  function addShortLines(textBlocks) {
    var hasBlock = new Set();
    textBlocks.forEach(function(elem) {
      while (elem) {
        hasBlock.add(elem);
        elem = elem.parentNode || elem.host || elem.defaultView && elem.defaultView.frameElement;
      }
    });

    //the outermost element around a block that has no other text
    var hasOneLine = new Map();
    var getLine = function(block) {
      var line = block;
      for (var parent = line.parentElement; parent; parent = line.parentElement) {
        if (!hasOneLine.has(parent)) hasOneLine.set(parent, countLines(parent) == 1);
        if (!hasOneLine.get(parent)) break;
        line = parent;
      }
      return line;
    };
    var countLines = function(elem) {
      var count = 0;
      someChildNodes(elem, function(node) {
        if (node.nodeType == 3 ? node.nodeValue.trim() : hasBlock.has(node) || node.nodeType == 1 && getInnerText(node)) count++;
        return count > 1;
      });
      return count;
    };

    //one <div> with a long text can be anything, two of the same kind are paragraphs
    var lines = textBlocks.map(getLine);
    var kinds = new Map();
    lines.filter(isSingleLine).forEach(function(line) {
      if (!kinds.has(line.parentNode)) kinds.set(line.parentNode, []);
      kinds.get(line.parentNode).push(getKind(line));
    });
    var isParagraph = function(elem) {
      var kind = getKind(elem), siblings = kinds.get(elem.parentNode) || [];
      return siblings.indexOf(kind) != siblings.lastIndexOf(kind);
    };
    var isShortLine = function(elem) {
      return isParagraph(elem) && isOnPage(elem) && !dontRead.call(elem) && !$(elem).css("display").startsWith("inline")
        && hasText(elem) && isSingleLine(elem);
    };

    var result = new Set();
    lines.forEach(function(line, index) {
      var before = [], after = [], elem = line;
      while ((elem = elem.previousElementSibling) && !hasBlock.has(elem)) before.unshift(elem);
      elem = line;
      while ((elem = elem.nextElementSibling) && !hasBlock.has(elem)) after.push(elem);
      before.filter(isShortLine).concat(textBlocks[index], after.filter(isShortLine)).forEach(result.add, result);
    });
    return Array.from(result);
  }

  function getKind(elem) {
    var classes = Array.from(elem.classList).filter(function(name) {return name != "read-aloud"});
    return [elem.tagName].concat(classes.sort()).join(".");
  }

  function isSingleLine(elem) {
    return !getInnerText(elem).includes("\n");
  }

  //links and captions don't count, and neither do the separators between links
  function hasText(elem) {
    return $(elem).is(":visible") && !$(elem).is("a[href], figure, " + self.ignoreTags) && someChildNodes(elem, function(node) {
      return node.nodeType == 3 ? /[\p{L}\p{N}]/u.test(node.nodeValue) : node.nodeType == 1 && hasText(node);
    });
  }

  function Gaussian() {
    var count = 0, mean = 0, squaredDeviations = 0;
    this.add = function(value) {
      // Welford's update avoids rescanning chunks and subtracting large squares.
      var delta = value - mean;
      mean += delta / ++count;
      squaredDeviations += delta * (value - mean);
    };
    this.isOutlier = function(value) {
      // Population variance measures the spread of the chunks scanned so far.
      return value > mean + 2*Math.sqrt(squaredDeviations / count);
    };
  }

  function getTexts(elem) {
    var toHide = $(elem).find(":visible").filter(dontRead).hide();
    $(elem).find("ol, ul").addBack("ol, ul").each(addNumbering);
    var texts = $(elem).data("read-aloud-multi-block")
      ? $(elem).children(":visible").get().map(getText)
      : getText(elem).split(paragraphSplitter);
    $(elem).find(".read-aloud-numbering").remove();
    toHide.show();
    return texts;
  }

  function addNumbering() {
    var children = $(this).children();
    var text = children.length ? getInnerText(children.get(0)) : null;
    if (text && !text.match(/^[(]?(\d|[a-zA-Z][).])/))
      children.each(function(index) {
        $("<span>").addClass("read-aloud-numbering").text((index +1) + ". ").prependTo(this);
      })
  }

  function dontRead() {
    var float = $(this).css("float");
    var position = $(this).css("position");
    return $(this).is(self.ignoreTags) || $(this).is("sup") || float == "right" || position == "fixed";
  }

  function getText(elem) {
    return addMissingPunctuation(elem.innerText).trim();
  }

  function addMissingPunctuation(text) {
    return text.replace(/(\w)(\s*?\r?\n)/g, "$1.$2");
  }

  function findHeadingsFor(block, prevBlock) {
    var result = [];
    var firstInnerElem = $(block).find("h1, h2, h3, h4, h5, h6, p").filter(":visible").get(0);
    var currentLevel = getHeadingLevel(firstInnerElem);
    var node = previousNode(block, true);
    while (node && node != prevBlock) {
      var ignore = $(node).is(self.ignoreTags);
      if (!ignore && node.nodeType == 1 && $(node).is(":visible")) {
        var level = getHeadingLevel(node);
        if (level < currentLevel) {
          result.push(node);
          currentLevel = level;
        }
      }
      node = previousNode(node, ignore);
    }
    return result.reverse();
  }

  function getHeadingLevel(elem) {
    var matches = elem && /^H(\d)$/i.exec(elem.tagName);
    return matches ? Number(matches[1]) : 100;
  }

  function previousNode(node, skipChildren) {
    if ($(node).is('body')) return null;
    if (node.nodeType == 1 && !skipChildren && node.lastChild) return node.lastChild;
    if (node.previousSibling) return node.previousSibling;
    if (node.parentNode) return previousNode(node.parentNode, true);
    return null;
  }

  function someChildNodes(elem, test) {
    var child = elem.firstChild;
    while (child) {
      if (test(child)) return true;
      child = child.nextSibling;
    }
    return false;
  }
}
