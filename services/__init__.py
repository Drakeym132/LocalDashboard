"""What the dashboard can do. Each service is a class in its own file, listed in server.App.

A service may have
  routes   a dict from 'METHOD /path', a regular expression, to the function that answers it. A GET's function is
           given the path's groups, and a POST's is given the request's JSON object. It returns data to send as
           JSON, a (bytes, type) pair, or a generator of text to stream. A ValueError becomes a 400 with its message.
  workers  functions that run for as long as the server does, each in a thread
and may push to open pages with events.publish(topic, data).
"""
