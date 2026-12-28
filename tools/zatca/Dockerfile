# ZATCA's offline tool needs Java 11 or later, but below 15.
# Download the SDK from ZATCA yourself and unpack it in tools/zatca/sdk. It may not be shared, so it is not in this project.
FROM eclipse-temurin:11-jre
RUN apt-get update && apt-get install -y --no-install-recommends jq && rm -rf /var/lib/apt/lists/*
COPY sdk /sdk
ENV FATOORA_HOME=/sdk/Apps SDK_CONFIG=/sdk/Configuration/config.json PATH="/sdk/Apps:${PATH}"
WORKDIR /sdk
CMD ["sh", "-c", "for file in /samples/saudi-*.xml; do echo \"== $file\"; fatoora -validate -invoice \"$file\"; done"]
