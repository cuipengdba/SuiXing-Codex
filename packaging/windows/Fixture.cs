// Read-only, synthetic app-server for the packaging tests. Never shipped in the MSI.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

class Fixture {
    static object Reply(string method) {
        switch(method) {
        case "initialize":
            return new {};
        case "account/read":
            return new {account=new {type="chatgpt", email="fixture@example.invalid"}};
        case "model/list":
            return new {data=new[] {new {model="fixture-only", isDefault=true}}};
        case "thread/list":
            return new {data=new[] {new {
                id=Environment.GetEnvironmentVariable("FIXTURE_THREAD"),
                cwd=Environment.GetEnvironmentVariable("FIXTURE_PROJECT"),
                name="fixture history", source="vscode", updatedAt=1000,
                status=new {type="idle"}
            }}};
        case "thread/turns/list":
            return new {data=new[] {new {
                id="turn-test", status="completed", startedAt=999, completedAt=1000,
                items=new object[] {
                    new {type="userMessage", content=new[] {new {type="text", text="fixture question"}}},
                    new {type="agentMessage", text="fixture answer"}
                }
            }}};
        default:
            throw new InvalidOperationException("Read-only fixture");
        }
    }

    static int Main(string[] args) {
        var marker=Environment.GetEnvironmentVariable("FIXTURE_PID");
        if (args.Length<1 || args[0]!="app-server" || String.IsNullOrEmpty(marker)) return 1;
        File.WriteAllText(marker, System.Diagnostics.Process.GetCurrentProcess().Id.ToString());
        Console.OutputEncoding=new UTF8Encoding(false);
        var json=new JavaScriptSerializer();
        string line;
        while ((line=Console.ReadLine())!=null) {
            var req=json.Deserialize<Dictionary<string,object>>(line);
            if (!req.ContainsKey("id")) continue;
            var method=(string)req["method"];
            try {
                Console.WriteLine(json.Serialize(new {jsonrpc="2.0", id=req["id"], result=Reply(method)}));
            } catch (InvalidOperationException) {
                File.WriteAllText(marker+".unexpected", method);
                return 2;
            }
        }
        return 0;
    }
}
