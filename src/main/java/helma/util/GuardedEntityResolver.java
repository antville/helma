package helma.util;

import java.io.IOException;
import java.net.URL;
import org.xml.sax.EntityResolver;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;

/**
 * Resolves the external entities and DTDs of an XML document through {@link UrlGuard}, so that a
 * crafted document cannot make the server read local files or request internal hosts.
 * Returning null would make the parser load the system identifier itself, without any check.
 */
public final class GuardedEntityResolver implements EntityResolver {
    /** Resolver without any opt-out, for parsers that do not know the settings of an application */
    public static final GuardedEntityResolver STRICT = new GuardedEntityResolver(false, false);

    private final boolean allowInternal;
    private final boolean allowProxied;

    public GuardedEntityResolver(boolean allowInternal, boolean allowProxied) {
        this.allowInternal = allowInternal;
        this.allowProxied = allowProxied;
    }

    public InputSource resolveEntity(String publicId, String systemId)
            throws SAXException, IOException {
        if (systemId == null) {
            return null;
        }

        URL url = new URL(systemId);
        String protocol = url.getProtocol();

        // UrlGuard skips all checks with allowInternalUrls = true, but a document must never
        // read local files; the setting is only meant to allow internal hosts here
        if (!"http".equalsIgnoreCase(protocol) && !"https".equalsIgnoreCase(protocol)) {
            throw new IOException("Refused to load external XML entity with scheme " + protocol);
        }

        InputSource source = new InputSource(
                UrlGuard.openStream(url, allowInternal, allowProxied));
        source.setPublicId(publicId);
        source.setSystemId(systemId);
        return source;
    }
}
